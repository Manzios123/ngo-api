import * as jose from 'jose'

export interface JWTPayload {
  userId: string
  role: 'admin' | 'editor'
  email: string
  iat?: number
  exp?: number
}

// Create JWT token
export async function createJWT(payload: JWTPayload, secret: string): Promise<string> {
  const secretKey = new TextEncoder().encode(secret)
  
  const jwt = await new jose.SignJWT(payload as unknown as jose.JWTPayload)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('7d')
    .sign(secretKey)

  return jwt
}

// Verify JWT token
export async function verifyJWT(token: string, secret: string): Promise<JWTPayload> {
  const secretKey = new TextEncoder().encode(secret)
  
  try {
    const { payload } = await jose.jwtVerify(token, secretKey)
    
    // Convert jose JWTPayload to our JWTPayload type
    const typedPayload: JWTPayload = {
      userId: payload.userId as string,
      role: payload.role as 'admin' | 'editor',
      email: payload.email as string,
      iat: payload.iat,
      exp: payload.exp
    }
    
    return typedPayload
  } catch (error) {
    throw new Error('Invalid or expired token')
  }
}

// Hash password using Web Crypto API (for development)
export async function hashPassword(password: string): Promise<string> {
  const encoder = new TextEncoder()
  const data = encoder.encode(password + 'your-salt-here') // Add salt
  const hashBuffer = await crypto.subtle.digest('SHA-256', data)
  const hashArray = Array.from(new Uint8Array(hashBuffer))
  const hashHex = hashArray.map(b => b.toString(16).padStart(2, '0')).join('')
  return hashHex
}

// Compare passwords
export async function comparePasswords(password: string, hash: string): Promise<boolean> {
  const hashedPassword = await hashPassword(password)
  return hashedPassword === hash
}