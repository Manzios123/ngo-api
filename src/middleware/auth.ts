import { createMiddleware } from 'hono/factory'
import { HTTPException } from 'hono/http-exception'
import { getCookie } from 'hono/cookie'
import { verifyJWT } from '../utils/auth'

export interface AuthVariables {
  user: {
    userId: string
    role: 'admin' | 'editor'
    email: string
  }
}

// Require authentication middleware
export const requireAuth = createMiddleware<{
  Bindings: {
    JWT_SECRET: string
  }
  Variables: AuthVariables
}>(async (c, next) => {
  const token = getCookie(c, 'ngo_session')
  
  if (!token) {
    throw new HTTPException(401, { message: 'Authentication required' })
  }

  try {
    // Verify JWT
    const payload = await verifyJWT(token, c.env.JWT_SECRET)
    
    // Set user in context
    c.set('user', {
      userId: payload.userId as string,
      role: payload.role as 'admin' | 'editor',
      email: payload.email as string
    })

    await next()
  } catch (error) {
    throw new HTTPException(401, { message: 'Invalid or expired session' })
  }
})

// Require specific role middleware
export function requireRole(allowedRoles: ('admin' | 'editor')[]) {
  return createMiddleware<{
    Variables: AuthVariables
  }>(async (c, next) => {
    const user = c.get('user')
    
    if (!user) {
      throw new HTTPException(401, { message: 'Authentication required' })
    }

    if (!allowedRoles.includes(user.role)) {
      throw new HTTPException(403, { 
        message: `Insufficient permissions. Required roles: ${allowedRoles.join(', ')}` 
      })
    }

    await next()
  })
}