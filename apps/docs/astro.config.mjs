// @ts-check
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';

// https://astro.build/config
export default defineConfig({
	integrations: [
		starlight({
			title: 'Stripstream Librarian',
			logo: {
				light: './src/assets/logo-mark-light.png',
				dark: './src/assets/logo-mark-dark.png',
			},
			favicon: '/favicon.png',
			social: [{ icon: 'github', label: 'Sources', href: 'https://github.com/julienfroidefond/stripstream-librarian' }],
			customCss: ['./src/styles/custom.css'],
			sidebar: [
				{
					label: 'Démarrage',
					items: [
						{ label: 'Introduction', slug: 'getting-started/introduction' },
						{ label: 'Installation', slug: 'getting-started/installation' },
						{ label: 'Configuration', slug: 'getting-started/configuration' },
						{ label: 'Dashboard', slug: 'getting-started/dashboard' },
						{ label: 'Diagnostic / Santé', slug: 'getting-started/diagnostics' },
						{ label: 'Paramètres', slug: 'getting-started/settings' },
						{ label: 'Avertissement légal', slug: 'getting-started/legal' },
					],
				},
				{
					label: 'Bibliothèques',
					items: [
						{ label: 'Gestion', slug: 'libraries/management' },
						{ label: 'Scan & Indexation', slug: 'libraries/scanning' },
					],
				},
				{
					label: 'Livres',
					items: [
						{ label: 'Formats supportés', slug: 'books/formats' },
						{ label: 'Métadonnées', slug: 'books/metadata' },
						{ label: 'Auteurs', slug: 'books/authors' },
						{ label: 'Miniatures', slug: 'books/thumbnails' },
						{ label: 'Renommage', slug: 'books/renaming' },
						{ label: 'Conversion CBR→CBZ', slug: 'books/conversion' },
						{ label: 'Télécharger un livre', slug: 'books/download' },
						{ label: 'Supprimer un livre', slug: 'books/deletion' },
					],
				},
				{
					label: 'Séries',
					items: [
						{ label: 'Gestion des séries', slug: 'series/management' },
						{ label: 'Genres', slug: 'series/genres' },
						{ label: 'Âges', slug: 'series/ages' },
						{ label: 'Listes de lecture', slug: 'series/reading-lists' },
						{ label: 'Séries liées & Recommandations', slug: 'series/related' },
						{ label: 'Notation', slug: 'series/ratings' },
						{ label: 'Volumes manquants', slug: 'series/missing-volumes' },
						{ label: 'Progression de lecture', slug: 'series/reading-progress' },
						{ label: 'Archives', slug: 'series/archives' },
						{ label: 'Séries orphelines', slug: 'series/orphans' },
					],
				},
				{
					label: 'Métadonnées externes',
					items: [
						{ label: 'Providers', slug: 'metadata/providers' },
						{ label: 'Synchronisation', slug: 'metadata/sync' },
						{ label: 'Auto-match & Refresh', slug: 'metadata/batch-refresh' },
						{ label: 'Lacunes de métadonnées', slug: 'metadata/gaps' },
					],
				},
				{
					label: 'Découverte',
					items: [
						{ label: 'Sources', slug: 'discovery/sources' },
						{ label: 'Ajouter à la bibliothèque', slug: 'discovery/add-to-library' },
						{ label: 'Wishlist', slug: 'discovery/wishlist' },
					],
				},
				{
					label: 'Téléchargements',
					items: [
						{ label: 'Vue d\'ensemble', slug: 'downloads/overview' },
						{ label: 'Prowlarr + qBittorrent / AllDebrid', slug: 'downloads/prowlarr' },
						{ label: 'Telegram Monitor', slug: 'downloads/telegram' },
						{ label: 'Fournisseurs directs', slug: 'downloads/ddl-providers' },
					],
				},
				{
					label: 'Jobs',
					items: [
						{ label: 'Vue d\'ensemble', slug: 'jobs/overview' },
						{ label: 'Indexation', slug: 'jobs/indexation' },
						{ label: 'Miniatures', slug: 'jobs/miniatures' },
						{ label: 'Métadonnées', slug: 'jobs/metadonnees' },
						{ label: 'Téléchargements', slug: 'jobs/telechargements' },
						{ label: 'AniList', slug: 'jobs/anilist' },
						{ label: 'Telegram Monitor', slug: 'jobs/telegram' },
						{ label: 'Référence des tâches', slug: 'reference/jobs' },
					],
				},
				{
					label: 'Intégrations',
					items: [
						{ label: 'AniList', slug: 'integrations/anilist' },
						{ label: 'Prowlarr', slug: 'integrations/prowlarr' },
						{ label: 'qBittorrent', slug: 'integrations/qbittorrent' },
						{ label: 'AllDebrid', slug: 'integrations/alldebrid' },
						{ label: 'Komga', slug: 'integrations/komga' },
						{ label: 'Telegram — Notifications', slug: 'integrations/telegram' },
					{ label: 'Telegram Monitor', slug: 'integrations/telegram-monitor' },
					],
				},
				{
					label: 'Référence',
					items: [
						{ label: 'API', slug: 'reference/api' },
						{ label: 'Utilisateurs & Tokens', slug: 'reference/users-tokens' },
						{ label: 'Variables d\'environnement', slug: 'reference/environment' },
						{ label: 'Changelog', slug: 'reference/changelog' },
					],
				},
			],
		}),
	],
});
