import { Hono } from 'hono'
import { z } from 'zod'
import { setCookie, deleteCookie, getCookie } from 'hono/cookie'
import { createJWT, verifyJWT, comparePasswords } from '../utils/auth'

const authRouter = new Hono<{
  Bindings: {
    DB: D1Database
    JWT_SECRET: string
  }
}>()

// Validation schemas
const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6)
})

const userResponseSchema = z.object({
  id: z.string(),
  email: z.string(),
  role: z.enum(['admin', 'editor']),
  is_active: z.number(),
  created_at: z.string()
})

// Login endpoint
authRouter.post('/login', async (c) => {
  try {
    const body = await c.req.json()
    const result = loginSchema.safeParse(body)
    
    if (!result.success) {
      return c.json({ 
        error: 'Validation failed', 
        details: result.error.issues
      }, 400)
    }
    
    const { email, password } = result.data
    const db = c.env.DB

    // Find user
    const user = await db.prepare(`
      SELECT id, email, password_hash, role, is_active, created_at
      FROM users
      WHERE email = ?
    `).bind(email).first<{
      id: string
      email: string
      password_hash: string
      role: string
      is_active: number
      created_at: string
    }>()

    if (!user) {
      return c.json({ error: 'Invalid credentials' }, 401)
    }

    // Check if user is active
    if (!user.is_active) {
      return c.json({ error: 'Account is inactive' }, 403)
    }

    // Verify password
    const isValidPassword = await comparePasswords(password, user.password_hash)
    if (!isValidPassword) {
      return c.json({ error: 'Invalid credentials' }, 401)
    }

    // Create JWT - NOTE: Added await
    const token = await createJWT({
      userId: user.id,
      role: user.role as 'admin' | 'editor',
      email: user.email
    }, c.env.JWT_SECRET)

    // Set HttpOnly cookie
    setCookie(c, 'ngo_session', token, {
      httpOnly: true,
      secure: true,
      sameSite: 'Strict',
      maxAge: 60 * 60 * 24 * 7, // 7 days
      path: '/'
    })

    // Return user data (excluding password)
    const userResponse = userResponseSchema.parse(user)
    return c.json({ user: userResponse })
  } catch (error) {
    console.error('Login error:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// Logout endpoint
authRouter.post('/logout', async (c) => {
  deleteCookie(c, 'ngo_session')
  return c.json({ message: 'Logged out successfully' })
})

// Get current user endpoint
authRouter.get('/me', async (c) => {
  const token = getCookie(c, 'ngo_session')
  
  if (!token) {
    return c.json({ error: 'Not authenticated' }, 401)
  }

  try {
    // Verify JWT - NOTE: Added await
    const payload = await verifyJWT(token, c.env.JWT_SECRET)
    
    // Get user from database
    const user = await c.env.DB.prepare(`
      SELECT id, email, role, is_active, created_at
      FROM users
      WHERE id = ? AND is_active = 1
    `).bind(payload.userId).first<{
      id: string
      email: string
      role: string
      is_active: number
      created_at: string
    }>()

    if (!user) {
      deleteCookie(c, 'ngo_session')
      return c.json({ error: 'User not found or inactive' }, 401)
    }

    const userResponse = userResponseSchema.parse(user)
    return c.json({ user: userResponse })
  } catch (error) {
    deleteCookie(c, 'ngo_session')
    return c.json({ error: 'Invalid or expired session' }, 401)
  }
})

export { authRouter }