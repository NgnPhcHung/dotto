import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { createRoomDevMiddleware } from '../../api/_dev/room-dev-middleware.ts'

export default defineConfig({
  plugins: [
    react(),
    // Room codes on `pnpm dev`: the Vercel /api/room route does not run under Vite.
    {
      name: 'dev-room',
      apply: 'serve',
      configureServer(server) {
        server.middlewares.use('/api/room', createRoomDevMiddleware())
      },
    },
  ],
})
