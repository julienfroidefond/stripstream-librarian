//! On-disk thumbnail layout: `<directory>/<book_id>.<webp|jpg|png>`, plus the
//! transient `<book_id>.raw` page extracted by the indexer before encoding.
//! Atomic writes go through `.<book_id>.<ext>-<uuid>.tmp` siblings, renamed
//! into place; a crash between the write and the rename leaves one behind,
//! which [`ThumbnailStore::purge_orphans`] removes once it is stale.

use std::collections::HashSet;
use std::io;
use std::path::{Component, Path, PathBuf};
use std::time::{Duration, SystemTime};

use anyhow::Result;
use tracing::warn;
use uuid::Uuid;

use crate::encode::{encode, EncodedThumbnail, ThumbnailExt};
use crate::settings::ThumbnailSettings;

const RAW_EXT: &str = "raw";
const TEMPORARY_SUFFIX: &str = ".tmp";
/// Age past which a temporary file is considered abandoned by a crashed
/// writer. A write is a single `fs::write` + rename (milliseconds), so an hour
/// leaves ample margin for a slow disk without ever deleting a live write.
pub const STALE_TEMPORARY_AGE: Duration = Duration::from_secs(60 * 60);

/// The thumbnail store of one configuration. All writes are atomic
/// (temporary file + rename), so a reader never sees a partial image.
#[derive(Debug, Clone)]
pub struct ThumbnailStore {
    settings: ThumbnailSettings,
}

impl ThumbnailStore {
    pub fn new(settings: ThumbnailSettings) -> Self {
        Self { settings }
    }

    pub fn settings(&self) -> &ThumbnailSettings {
        &self.settings
    }

    pub fn directory(&self) -> &Path {
        &self.settings.directory
    }

    /// Encode a raw page image with the configured size, quality and format.
    /// CPU bound: call it from a blocking task.
    pub fn encode(&self, source: &[u8]) -> Result<EncodedThumbnail> {
        encode(source, &self.settings)
    }

    /// Path of the thumbnail of `book_id` with extension `ext`.
    pub fn path_for(&self, book_id: Uuid, ext: ThumbnailExt) -> PathBuf {
        self.directory().join(format!("{book_id}.{}", ext.as_str()))
    }

    /// Path of the raw (not yet encoded) page of `book_id`.
    pub fn raw_path_for(&self, book_id: Uuid) -> PathBuf {
        self.directory().join(format!("{book_id}.{RAW_EXT}"))
    }

    /// Canonical store directory, created when missing. The configured
    /// directory comes from `app_settings`; refuse anything that is not a
    /// concrete absolute folder before touching the filesystem.
    fn prepared_directory(&self) -> io::Result<PathBuf> {
        let directory = self.directory();
        validate_directory(directory)?;
        std::fs::create_dir_all(directory)?;
        canonical_directory(directory)
    }

    /// Canonical store directory, without creating it.
    fn existing_directory(&self) -> io::Result<PathBuf> {
        validate_directory(self.directory())?;
        canonical_directory(self.directory())
    }

    /// Book a store file belongs to: `<uuid>.<webp|jpg|png|raw>`. Any other
    /// file name (temporary files included) returns `None`.
    pub fn book_id_of(path: &Path) -> Option<Uuid> {
        let stem = path.file_stem()?.to_str()?;
        let ext = path.extension()?.to_str()?;
        if ext != RAW_EXT && ThumbnailExt::from_file_ext(ext).is_none() {
            return None;
        }
        Uuid::parse_str(stem).ok()
    }

    /// Book of a temporary file left by an atomic write:
    /// `.<uuid>.<webp|jpg|png|raw>-<uuid>.tmp`. Any other name returns `None`.
    pub fn temporary_book_id_of(path: &Path) -> Option<Uuid> {
        let name = path.file_name()?.to_str()?;
        let inner = name.strip_prefix('.')?.strip_suffix(TEMPORARY_SUFFIX)?;
        // `<target>-<uuid>`: the write's own UUID is the last 36 characters.
        let split = inner.len().checked_sub(37)?;
        if !inner.is_char_boundary(split) {
            return None;
        }
        let (target, write_id) = inner.split_at(split);
        Uuid::parse_str(write_id.strip_prefix('-')?).ok()?;
        Self::book_id_of(Path::new(target))
    }

    /// Atomically publish `thumbnail` as the thumbnail of `book_id`, then drop
    /// the thumbnails of the same book left in another format. Returns the
    /// published path.
    pub fn publish(&self, book_id: Uuid, thumbnail: &EncodedThumbnail) -> io::Result<PathBuf> {
        let directory = self.prepared_directory()?;
        let file_name = format!("{book_id}.{}", thumbnail.ext.as_str());
        write_atomic(&directory, &file_name, &thumbnail.bytes)?;
        for ext in ThumbnailExt::ALL {
            if ext != thumbnail.ext {
                remove_if_present(&directory, &format!("{book_id}.{}", ext.as_str()));
            }
        }
        // Keep returning the configured path: it is the one persisted in the
        // database and read back by the API, even when an ancestor is a
        // symlink (macOS `/var` -> `/private/var`).
        Ok(self.path_for(book_id, thumbnail.ext))
    }

    /// Atomically store the raw page of `book_id`, to be encoded later.
    pub fn stage_raw(&self, book_id: Uuid, bytes: &[u8]) -> io::Result<PathBuf> {
        let directory = self.prepared_directory()?;
        write_atomic(&directory, &format!("{book_id}.{RAW_EXT}"), bytes)?;
        Ok(self.raw_path_for(book_id))
    }

    /// Encode the staged raw page of `book_id`, publish it and delete the raw
    /// file. Returns the published path.
    pub fn publish_raw(&self, book_id: Uuid, raw_path: &Path) -> Result<PathBuf> {
        let directory = self.prepared_directory()?;
        let raw = std::fs::canonicalize(raw_path).map_err(|e| {
            anyhow::anyhow!("failed to resolve raw image {}: {e}", raw_path.display())
        })?;
        if raw.parent() != Some(directory.as_path()) || !raw.starts_with(&directory) {
            anyhow::bail!(
                "raw image {} is outside the thumbnail directory {}",
                raw_path.display(),
                directory.display()
            );
        }
        let file_name = raw
            .file_name()
            .and_then(|name| name.to_str())
            .ok_or_else(|| anyhow::anyhow!("invalid raw image name {}", raw_path.display()))?;
        let bytes = std::fs::read(&raw)
            .map_err(|e| anyhow::anyhow!("failed to read raw image {}: {e}", raw.display()))?;
        let thumbnail = self.encode(&bytes)?;
        self.publish(book_id, &thumbnail)?;
        remove_if_present(&directory, file_name);
        Ok(self.path_for(book_id, thumbnail.ext))
    }

    /// Delete every file of `book_id` (all formats and the raw page). Returns
    /// the number of thumbnails removed, raw pages excluded.
    ///
    /// Leftover temporary files are not looked for here: that needs a
    /// directory scan, and callers purge books one by one in a loop. They are
    /// swept by [`Self::purge_orphans`].
    pub fn purge(&self, book_id: Uuid) -> usize {
        let Ok(directory) = self.existing_directory() else {
            return 0;
        };
        remove_if_present(&directory, &format!("{book_id}.{RAW_EXT}"));
        ThumbnailExt::ALL
            .into_iter()
            .filter(|ext| remove_if_present(&directory, &format!("{book_id}.{}", ext.as_str())))
            .count()
    }

    /// Delete the store files whose book is not in `known_books`, and the
    /// temporary files of any book older than [`STALE_TEMPORARY_AGE`] (left by
    /// a crash between write and rename; younger ones may be a write in
    /// progress). Returns the number of files removed.
    pub fn purge_orphans(&self, known_books: &HashSet<Uuid>) -> usize {
        self.purge_orphans_at(known_books, SystemTime::now())
    }

    fn purge_orphans_at(&self, known_books: &HashSet<Uuid>, now: SystemTime) -> usize {
        let Ok(directory) = self.existing_directory() else {
            return 0;
        };
        let Ok(entries) = std::fs::read_dir(&directory) else {
            return 0;
        };
        entries
            .flatten()
            .filter_map(|entry| entry.file_name().into_string().ok())
            .filter(|name| {
                let path = directory.join(name);
                if let Some(book_id) = Self::book_id_of(&path) {
                    return !known_books.contains(&book_id);
                }
                Self::temporary_book_id_of(&path).is_some() && is_stale(&path, now)
            })
            .filter(|name| remove_if_present(&directory, name))
            .count()
    }
}

/// Reject directories that are not a concrete absolute folder: relative
/// paths, the filesystem root and any `..` component are refused. A directory
/// that already exists must be a real directory, not a symlink, so replacing
/// the configured leaf cannot redirect the whole store.
///
/// Public because the API validates `app_settings.thumbnail.directory` with
/// the same rule before persisting it (CodeQL `rust/path-injection`).
pub fn validate_directory(directory: &Path) -> io::Result<()> {
    if !directory.is_absolute() {
        return Err(invalid_input("thumbnail directory must be absolute"));
    }
    if directory.parent().is_none() {
        return Err(invalid_input(
            "thumbnail directory cannot be the filesystem root",
        ));
    }
    if directory
        .components()
        .any(|component| matches!(component, Component::ParentDir))
    {
        return Err(invalid_input(
            "thumbnail directory cannot contain a parent directory component",
        ));
    }
    match std::fs::symlink_metadata(directory) {
        Ok(metadata) => {
            if metadata.file_type().is_symlink() {
                return Err(invalid_input(
                    "thumbnail directory must not be a symbolic link",
                ));
            }
            if !metadata.is_dir() {
                return Err(invalid_input("thumbnail directory must be a directory"));
            }
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => {}
        Err(error) => return Err(error),
    }
    Ok(())
}

/// Canonicalise the configured directory; the leaf was already checked to be a
/// real directory by [`validate_directory`].
fn canonical_directory(directory: &Path) -> io::Result<PathBuf> {
    let canonical = std::fs::canonicalize(directory)?;
    if !canonical.is_dir() {
        return Err(invalid_input("thumbnail directory must be a directory"));
    }
    Ok(canonical)
}

/// Join a single file name under a canonical directory, refusing anything
/// that could escape it (separators, `..`, empty names).
fn confined_file(directory: &Path, file_name: &str) -> io::Result<PathBuf> {
    if file_name.is_empty()
        || file_name == "."
        || file_name == ".."
        || file_name.contains('/')
        || file_name.contains('\\')
    {
        return Err(invalid_input("invalid thumbnail file name"));
    }
    let path = directory.join(file_name);
    if path.parent() != Some(directory) || !path.starts_with(directory) {
        return Err(invalid_input("thumbnail path escapes its directory"));
    }
    Ok(path)
}

fn invalid_input(message: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidInput, message)
}

/// Write `bytes` to `file_name` under `directory` through a temporary sibling
/// and a rename. `directory` is canonical and `file_name` is confined to it.
fn write_atomic(directory: &Path, file_name: &str, bytes: &[u8]) -> io::Result<()> {
    let directory = std::fs::canonicalize(directory)?;
    let path = confined_file(&directory, file_name)?;
    let temporary = temporary_sibling(&path)?;
    std::fs::write(&temporary, bytes)?;
    if let Err(error) = std::fs::rename(&temporary, &path) {
        let _ = std::fs::remove_file(&temporary);
        return Err(error);
    }
    Ok(())
}

/// Unique temporary sibling of `path`: `.<file name>-<uuid>.tmp`, recognised
/// by [`ThumbnailStore::temporary_book_id_of`].
fn temporary_sibling(path: &Path) -> io::Result<PathBuf> {
    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| io::Error::other("invalid thumbnail file name"))?;
    Ok(path.with_file_name(format!(".{file_name}-{}{TEMPORARY_SUFFIX}", Uuid::new_v4())))
}

/// Whether `path` was last modified at least [`STALE_TEMPORARY_AGE`] before
/// `now`. Unreadable metadata counts as fresh: never delete on doubt.
fn is_stale(path: &Path, now: SystemTime) -> bool {
    std::fs::metadata(path)
        .and_then(|metadata| metadata.modified())
        .ok()
        .and_then(|modified| now.duration_since(modified).ok())
        .is_some_and(|age| age >= STALE_TEMPORARY_AGE)
}

/// Remove `file_name` under `directory` when it exists. The directory is
/// canonicalised and the file name is confined to it before the delete.
/// Returns whether a file was removed; failures other than "not found" are
/// logged (an invalid name is one of them, and is logged too).
fn remove_if_present(directory: &Path, file_name: &str) -> bool {
    let path = match std::fs::canonicalize(directory)
        .and_then(|directory| confined_file(&directory, file_name))
    {
        Ok(path) => path,
        Err(error) => {
            warn!(
                target: "thumbnail",
                "[THUMBNAIL] cannot delete {file_name}: {error}"
            );
            return false;
        }
    };
    match std::fs::remove_file(&path) {
        Ok(()) => true,
        Err(error) if error.kind() == io::ErrorKind::NotFound => false,
        Err(error) => {
            warn!(target: "thumbnail", "[THUMBNAIL] cannot delete {}: {error}", path.display());
            false
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::encode::test_images::png_bytes;
    use crate::settings::ThumbnailFormat;

    fn store(dir: &Path, format: ThumbnailFormat) -> ThumbnailStore {
        ThumbnailSettings {
            directory: dir.to_path_buf(),
            format,
            ..ThumbnailSettings::default()
        }
        .store()
    }

    fn files(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(dir)
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn publish_writes_atomically_into_a_created_directory() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("nested/thumbs");
        let store = store(&dir, ThumbnailFormat::Webp);
        let book = Uuid::new_v4();
        let thumbnail = EncodedThumbnail {
            bytes: b"bytes".to_vec(),
            ext: ThumbnailExt::Webp,
        };

        let path = store.publish(book, &thumbnail).unwrap();

        assert_eq!(path, dir.join(format!("{book}.webp")));
        assert_eq!(std::fs::read(&path).unwrap(), b"bytes");
        assert_eq!(
            files(&dir),
            vec![format!("{book}.webp")],
            "no temp file left"
        );
    }

    #[test]
    fn publish_replaces_a_thumbnail_stored_in_another_format() {
        let dir = tempfile::tempdir().unwrap();
        let store = store(dir.path(), ThumbnailFormat::Webp);
        let book = Uuid::new_v4();
        std::fs::write(store.path_for(book, ThumbnailExt::Webp), b"old").unwrap();

        let thumbnail = EncodedThumbnail {
            bytes: b"new".to_vec(),
            ext: ThumbnailExt::Jpg,
        };
        store.publish(book, &thumbnail).unwrap();

        assert_eq!(files(dir.path()), vec![format!("{book}.jpg")]);
    }

    #[test]
    fn staged_raw_page_is_encoded_published_and_removed() {
        let dir = tempfile::tempdir().unwrap();
        let store = store(dir.path(), ThumbnailFormat::Png);
        let book = Uuid::new_v4();

        let raw = store.stage_raw(book, &png_bytes(600, 800)).unwrap();
        assert_eq!(raw, dir.path().join(format!("{book}.raw")));

        let published = store.publish_raw(book, &raw).unwrap();
        assert_eq!(published, dir.path().join(format!("{book}.png")));
        assert!(!raw.exists());
        let (w, h) = image::GenericImageView::dimensions(
            &image::load_from_memory(&std::fs::read(&published).unwrap()).unwrap(),
        );
        assert_eq!((w, h), (300, 400));
    }

    #[test]
    fn purge_removes_every_format_and_the_raw_page() {
        let dir = tempfile::tempdir().unwrap();
        let store = store(dir.path(), ThumbnailFormat::Webp);
        let book = Uuid::new_v4();
        let other = Uuid::new_v4();
        for name in [
            format!("{book}.webp"),
            format!("{book}.jpg"),
            format!("{book}.raw"),
            format!("{other}.webp"),
        ] {
            std::fs::write(dir.path().join(name), b"x").unwrap();
        }

        assert_eq!(store.purge(book), 2, "raw pages are not counted");
        assert_eq!(files(dir.path()), vec![format!("{other}.webp")]);
        assert_eq!(store.purge(book), 0);
    }

    #[test]
    fn purge_orphans_keeps_known_books_and_foreign_files() {
        let dir = tempfile::tempdir().unwrap();
        let store = store(dir.path(), ThumbnailFormat::Webp);
        let kept = Uuid::new_v4();
        let orphan = Uuid::new_v4();
        for name in [
            format!("{kept}.webp"),
            format!("{orphan}.png"),
            format!("{orphan}.raw"),
            "README.txt".to_string(),
            "not-a-uuid.webp".to_string(),
        ] {
            std::fs::write(dir.path().join(name), b"x").unwrap();
        }

        let removed = store.purge_orphans(&HashSet::from([kept]));

        assert_eq!(removed, 2);
        let mut expected = vec![
            "README.txt".to_string(),
            format!("{kept}.webp"),
            "not-a-uuid.webp".to_string(),
        ];
        expected.sort();
        assert_eq!(files(dir.path()), expected);
    }

    fn set_modified(path: &Path, time: SystemTime) {
        std::fs::File::options()
            .write(true)
            .open(path)
            .unwrap()
            .set_modified(time)
            .unwrap();
    }

    #[test]
    fn purge_orphans_removes_stale_temporaries_but_not_a_write_in_progress() {
        let dir = tempfile::tempdir().unwrap();
        let store = store(dir.path(), ThumbnailFormat::Webp);
        let kept = Uuid::new_v4();
        let stale_known = format!(".{kept}.webp-{}.tmp", Uuid::new_v4());
        let stale_orphan = format!(".{}.raw-{}.tmp", Uuid::new_v4(), Uuid::new_v4());
        let fresh = format!(".{kept}.png-{}.tmp", Uuid::new_v4());
        let foreign = format!(".notes.webp-{}.tmp", Uuid::new_v4());
        let modified = SystemTime::now();
        for name in [
            format!("{kept}.webp"),
            stale_known,
            stale_orphan,
            fresh.clone(),
            foreign.clone(),
        ] {
            let path = dir.path().join(name);
            std::fs::write(&path, b"x").unwrap();
            set_modified(&path, modified);
        }

        // Just below the threshold: nothing is touched.
        let almost = modified + STALE_TEMPORARY_AGE - Duration::from_secs(1);
        assert_eq!(store.purge_orphans_at(&HashSet::from([kept]), almost), 0);

        // `fresh` is a write still in progress when the threshold is reached.
        let later = modified + STALE_TEMPORARY_AGE;
        set_modified(&dir.path().join(&fresh), later);
        assert_eq!(store.purge_orphans_at(&HashSet::from([kept]), later), 2);

        let mut expected = vec![format!("{kept}.webp"), fresh, foreign];
        expected.sort();
        assert_eq!(files(dir.path()), expected);
    }

    #[test]
    fn temporary_book_id_of_parses_write_atomic_names_only() {
        let book = Uuid::new_v4();
        for ext in ["webp", "jpg", "png", "raw"] {
            let path = format!("/t/.{book}.{ext}-{}.tmp", Uuid::new_v4());
            assert_eq!(
                ThumbnailStore::temporary_book_id_of(Path::new(&path)),
                Some(book)
            );
        }
        for name in [
            format!("/t/{book}.webp"),
            format!("/t/.{book}.gif-{}.tmp", Uuid::new_v4()),
            format!("/t/.{book}.webp-nope.tmp"),
            format!("/t/{book}.webp-{}.tmp", Uuid::new_v4()),
            "/t/.tmp".to_string(),
            "/t/.é.tmp".to_string(),
        ] {
            assert_eq!(ThumbnailStore::temporary_book_id_of(Path::new(&name)), None);
        }
    }

    #[test]
    fn write_atomic_names_its_temporary_after_the_target() {
        // Ties the parser to the naming actually used by `write_atomic`.
        let store = store(Path::new("/t"), ThumbnailFormat::Webp);
        let book = Uuid::new_v4();
        for path in [
            store.path_for(book, ThumbnailExt::Webp),
            store.raw_path_for(book),
        ] {
            let temporary = temporary_sibling(&path).unwrap();
            assert_eq!(temporary.parent(), path.parent());
            assert_eq!(ThumbnailStore::temporary_book_id_of(&temporary), Some(book));
        }
    }

    #[test]
    fn purge_orphans_tolerates_a_missing_directory() {
        let dir = tempfile::tempdir().unwrap();
        let store = store(&dir.path().join("absent"), ThumbnailFormat::Webp);
        assert_eq!(store.purge_orphans(&HashSet::new()), 0);
    }

    #[test]
    fn book_id_of_parses_store_file_names_only() {
        let book = Uuid::new_v4();
        for ext in ["webp", "jpg", "png", "raw"] {
            let path = PathBuf::from(format!("/t/{book}.{ext}"));
            assert_eq!(ThumbnailStore::book_id_of(&path), Some(book));
        }
        assert_eq!(
            ThumbnailStore::book_id_of(Path::new(&format!("/t/{book}.gif"))),
            None
        );
        assert_eq!(
            ThumbnailStore::book_id_of(Path::new(&format!("/t/.{book}.webp-x.tmp"))),
            None
        );
        assert_eq!(ThumbnailStore::book_id_of(Path::new("/t/abc.webp")), None);
    }

    #[test]
    fn path_for_uses_the_configured_directory() {
        let store = store(Path::new("/srv/thumbs"), ThumbnailFormat::Webp);
        let book = Uuid::new_v4();
        assert_eq!(
            store.path_for(book, ThumbnailExt::Png),
            PathBuf::from(format!("/srv/thumbs/{book}.png"))
        );
        assert_eq!(
            store.raw_path_for(book),
            PathBuf::from(format!("/srv/thumbs/{book}.raw"))
        );
    }

    // -----------------------------------------------------------------------
    // Path confinement (CodeQL `rust/path-injection`)
    // -----------------------------------------------------------------------

    #[test]
    fn validate_directory_rejects_relative_parent_and_root_paths() {
        for dir in ["thumbs", ".", "thumbs/../other", "/srv/../etc", "/"] {
            assert!(
                validate_directory(Path::new(dir)).is_err(),
                "{dir} must be rejected"
            );
        }
        assert!(validate_directory(Path::new("/srv/thumbs")).is_ok());
    }

    #[test]
    fn validate_directory_rejects_a_regular_file() {
        let root = tempfile::tempdir().unwrap();
        let file = root.path().join("thumbs");
        std::fs::write(&file, b"x").unwrap();

        assert!(validate_directory(&file).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn publish_refuses_a_configured_directory_replaced_by_a_symlink() {
        let root = tempfile::tempdir().unwrap();
        let real = root.path().join("real");
        let link = root.path().join("thumbs");
        std::fs::create_dir(&real).unwrap();
        std::os::unix::fs::symlink(&real, &link).unwrap();

        let store = store(&link, ThumbnailFormat::Webp);
        let thumbnail = EncodedThumbnail {
            bytes: b"bytes".to_vec(),
            ext: ThumbnailExt::Webp,
        };

        assert!(store.publish(Uuid::new_v4(), &thumbnail).is_err());
        assert!(
            files(&real).is_empty(),
            "nothing may be written through the link"
        );
    }

    #[test]
    fn publish_refuses_a_parent_dir_component_in_the_configured_directory() {
        let root = tempfile::tempdir().unwrap();
        let nested = root.path().join("thumbs");
        std::fs::create_dir(&nested).unwrap();
        let escaping = nested.join("..").join("elsewhere");

        let store = store(&escaping, ThumbnailFormat::Webp);
        let thumbnail = EncodedThumbnail {
            bytes: b"bytes".to_vec(),
            ext: ThumbnailExt::Webp,
        };

        assert!(store.publish(Uuid::new_v4(), &thumbnail).is_err());
        assert!(!root.path().join("elsewhere").exists());
    }

    #[test]
    fn publish_raw_refuses_a_raw_page_outside_the_store() {
        let store_root = tempfile::tempdir().unwrap();
        let other = tempfile::tempdir().unwrap();
        let store = store(store_root.path(), ThumbnailFormat::Webp);
        let book = Uuid::new_v4();
        let outside = other.path().join(format!("{book}.raw"));
        std::fs::write(&outside, png_bytes(600, 800)).unwrap();

        let error = store.publish_raw(book, &outside).unwrap_err();

        assert!(
            error
                .to_string()
                .contains("outside the thumbnail directory"),
            "unexpected error: {error}"
        );
        assert!(outside.exists(), "the foreign raw page is not deleted");
    }

    #[test]
    fn publish_raw_refuses_a_parent_dir_traversal() {
        let root = tempfile::tempdir().unwrap();
        let store = store(&root.path().join("thumbs"), ThumbnailFormat::Webp);
        let book = Uuid::new_v4();
        std::fs::create_dir_all(root.path().join("thumbs")).unwrap();
        let outside = root.path().join(format!("{book}.raw"));
        std::fs::write(&outside, png_bytes(600, 800)).unwrap();

        let traversal = root
            .path()
            .join("thumbs")
            .join("..")
            .join(format!("{book}.raw"));

        assert!(store.publish_raw(book, &traversal).is_err());
        assert!(outside.exists());
    }

    #[cfg(unix)]
    #[test]
    fn publish_raw_refuses_a_symlinked_raw_page_pointing_outside() {
        let root = tempfile::tempdir().unwrap();
        let store = store(&root.path().join("thumbs"), ThumbnailFormat::Webp);
        let book = Uuid::new_v4();
        std::fs::create_dir_all(root.path().join("thumbs")).unwrap();
        let outside = root.path().join(format!("{book}.raw"));
        std::fs::write(&outside, png_bytes(600, 800)).unwrap();
        let link = root.path().join("thumbs").join(format!("{book}.raw"));
        std::os::unix::fs::symlink(&outside, &link).unwrap();

        assert!(store.publish_raw(book, &link).is_err());
        assert!(outside.exists(), "the target of the link is untouched");
    }

    #[test]
    fn confined_file_accepts_a_plain_name_only() {
        let root = tempfile::tempdir().unwrap();
        let directory = std::fs::canonicalize(root.path()).unwrap();
        let book = Uuid::new_v4();

        for name in [format!("{book}.webp"), format!("{book}.raw")] {
            let path = confined_file(&directory, &name).unwrap();
            assert_eq!(path.parent(), Some(directory.as_path()));
        }
        for name in [
            "".to_string(),
            ".".to_string(),
            "..".to_string(),
            format!("../{book}.webp"),
            format!("/{book}.webp"),
            format!("nested/{book}.webp"),
            format!("nested\\{book}.webp"),
        ] {
            assert!(
                confined_file(&directory, &name).is_err(),
                "{name} must be rejected"
            );
        }
    }
}
