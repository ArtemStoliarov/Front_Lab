# PageTurn server (labs 5–6)
    npm install && npm start      # http://localhost:3000 , API docs: /docs
- `public/index.html` — the React front-end (served statically)
- REST: `/api/titles`, `/api/titles/:id/comments`, `/api/register|login|logout`
- React SSR fragments: `/fragments/comments?titleId=1&page=1`, `/fragments/greeting`
- bcrypt password hashes, JWT in an httpOnly cookie, SQLite database `pageturn.db`

## Modes
`public/index.html` detects the API on load. Served by this server it uses `/api/*` for titles, sign-in and comments;
opened as a plain file or from a static host it falls back to browser storage.
The “Get books” page searches Project Gutenberg through Gutendex (needs internet). Reading a found book downloads its text;
in server mode this goes through `/api/gutenberg` (Node 18+), otherwise the browser tries the download directly and, if the source blocks it, offers a link to gutenberg.org.
Books added from the device (.epub, .txt, .cbz/.zip, images) are kept in the browser’s IndexedDB.

## Note
The front-end only talks to `/api/*` when `public/index.html` contains `<meta name="pt-server" content="1">`.
Opening the plain `pageturn.html` file (file://) or a static host keeps it in browser-storage mode with no network errors.
