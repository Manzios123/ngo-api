import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { HTTPException } from 'hono/http-exception'
import { logger } from 'hono/logger'
import { authRouter } from './routes/auth'
import { newsRouter } from './routes/news'
import { publicRouter } from './routes/public'
import { requireAuth } from './middleware/auth'
import type { AuthVariables } from './middleware/auth'

type Bindings = {
  DB: D1Database
  JWT_SECRET: string
}

type Variables = AuthVariables

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>()

// Middleware
app.use('*', logger())
app.use('*', cors({
  origin: ['http://localhost:3000', 'http://localhost:5173'],
  credentials: true,
  allowHeaders: ['Content-Type', 'Authorization'],
  allowMethods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  exposeHeaders: ['Content-Length'],
  maxAge: 600,
}))

// Error handling
app.onError((err, c) => {
  if (err instanceof HTTPException) {
    return err.getResponse()
  }
  
  console.error('Unexpected error:', err)
  return c.json({ error: 'Internal Server Error' }, 500)
})

// Routes
app.route('/auth', authRouter)
app.route('/public', publicRouter)

// Protected routes
const protectedApp = new Hono<{ Bindings: Bindings; Variables: Variables }>()
protectedApp.use('*', requireAuth)
protectedApp.route('/news_posts', newsRouter)
app.route('', protectedApp)

// Health check
app.get('/', (c) => c.json({ 
  status: 'OK', 
  timestamp: new Date().toISOString(),
  endpoints: {
    auth: ['POST /auth/login', 'POST /auth/logout', 'GET /auth/me'],
    news: ['GET /news_posts', 'POST /news_posts', 'PATCH /news_posts/:id', 'POST /news_posts/:id/submit-review', 'POST /news_posts/:id/publish', 'POST /news_posts/:id/unpublish'],
    public: ['GET /public/news', 'GET /public/news/:slug']
  }
}))

export default app