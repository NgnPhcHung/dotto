import { z } from 'zod'

// Skip Zod's eval probe: under CSP without 'unsafe-eval' it logs a violation. Zod reads this at schema build.
z.config({ jitless: true })
