import { Hono } from 'hono'
import { z } from 'zod'
import { requireRole } from '../middleware/auth'
import type { AuthVariables } from '../middleware/auth'

const newsRouter = new Hono<{
  Bindings: {
    DB: D1Database
  }
  Variables: AuthVariables
}>()

// Validation schemas
const createNewsSchema = z.object({
  title_en: z.string().min(1, 'English title is required'),
  title_fr: z.string().optional(),
  title_rw: z.string().optional(),
  excerpt_en: z.string().optional(),
  excerpt_fr: z.string().optional(),
  excerpt_rw: z.string().optional(),
  body_en: z.string().min(1, 'English body is required'),
  body_fr: z.string().optional(),
  body_rw: z.string().optional(),
  published_date: z.string().optional(),
  slug: z.string().optional()
})

const updateNewsSchema = createNewsSchema.partial()

type CreateNewsData = z.infer<typeof createNewsSchema>
type UpdateNewsData = z.infer<typeof updateNewsSchema>

// Helper function to generate slug
function generateSlug(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/--+/g, '-')
    .trim()
}

// Helper function for audit logging
async function logAudit(
  db: D1Database,
  actorUserId: string,
  action: string,
  entityType: string,
  entityId: string | null,
  metaJson: Record<string, any> = {}
) {
  await db.prepare(`
    INSERT INTO audit_log (id, actor_user_id, action, entity_type, entity_id, meta_json)
    VALUES (?, ?, ?, ?, ?, ?)
  `).bind(
    crypto.randomUUID(),
    actorUserId,
    action,
    entityType,
    entityId,
    JSON.stringify(metaJson)
  ).run()
}

// GET all news posts (with optional status filter)
newsRouter.get(
  '/',
  requireRole(['admin', 'editor']),
  async (c) => {
    try {
      const url = new URL(c.req.url)
      const status = url.searchParams.get('status')
      
      // Validate query parameters
      if (status && !['draft', 'in_review', 'published'].includes(status)) {
        return c.json({ error: 'Invalid status value' }, 400)
      }
      
      const db = c.env.DB
      const user = c.get('user')

      let query = `
        SELECT 
          np.*,
          creator.email as created_by_email,
          updater.email as updated_by_email
        FROM news_posts np
        LEFT JOIN users creator ON np.created_by = creator.id
        LEFT JOIN users updater ON np.updated_by = updater.id
      `
      const params: any[] = []

      if (status) {
        query += ' WHERE np.status = ?'
        params.push(status)
      }

      // Editors can only see their own drafts and in_review posts
      if (user.role === 'editor') {
        if (params.length > 0) {
          query += ' AND (np.created_by = ? OR np.status = ?)'
          params.push(user.userId, 'published')
        } else {
          query += ' WHERE (np.created_by = ? OR np.status = ?)'
          params.push(user.userId, 'published')
        }
      }

      query += ' ORDER BY np.created_at DESC'

      const newsPosts = await db.prepare(query).bind(...params).all()

      return c.json({ news_posts: newsPosts.results })
    } catch (error) {
      console.error('Get news error:', error)
      return c.json({ error: 'Internal server error' }, 500)
    }
  }
)

// Create news post
newsRouter.post(
  '/',
  requireRole(['admin', 'editor']),
  async (c) => {
    try {
      const body = await c.req.json()
      const result = createNewsSchema.safeParse(body)
      
      if (!result.success) {
        return c.json({ 
          error: 'Validation failed', 
          details: result.error.issues // Changed from errors to issues
        }, 400)
      }
      
      const data = result.data
      const user = c.get('user')
      const db = c.env.DB

      const slug = data.slug || generateSlug(data.title_en)
      const id = crypto.randomUUID()

      // Check if slug exists
      const existingSlug = await db.prepare(`
        SELECT id FROM news_posts WHERE slug = ?
      `).bind(slug).first<{ id: string }>()

      if (existingSlug) {
        return c.json({ error: 'Slug already exists' }, 400)
      }

      // Insert news post
      await db.prepare(`
        INSERT INTO news_posts (
          id, slug, status, title_en, title_fr, title_rw,
          excerpt_en, excerpt_fr, excerpt_rw,
          body_en, body_fr, body_rw,
          published_date, created_by, updated_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
      `).bind(
        id,
        slug,
        'draft',
        data.title_en,
        data.title_fr || null,
        data.title_rw || null,
        data.excerpt_en || null,
        data.excerpt_fr || null,
        data.excerpt_rw || null,
        data.body_en,
        data.body_fr || null,
        data.body_rw || null,
        data.published_date || null,
        user.userId,
        user.userId
      ).run()

      // Log audit
      await logAudit(db, user.userId, 'create', 'news_post', id, {
        title: data.title_en,
        status: 'draft'
      })

      // Return created post
      const createdPost = await db.prepare(`
        SELECT * FROM news_posts WHERE id = ?
      `).bind(id).first()

      return c.json(createdPost, 201)
    } catch (error) {
      console.error('Create news error:', error)
      return c.json({ error: 'Failed to create news post' }, 500)
    }
  }
)

// Update news post
newsRouter.patch(
  '/:id',
  requireRole(['admin', 'editor']),
  async (c) => {
    try {
      const id = c.req.param('id')
      const body = await c.req.json()
      const result = updateNewsSchema.safeParse(body)
      
      if (!result.success) {
        return c.json({ 
          error: 'Validation failed', 
          details: result.error.issues // Changed from errors to issues
        }, 400)
      }
      
      const data = result.data
      const user = c.get('user')
      const db = c.env.DB

      // Get existing post
      const existingPost = await db.prepare(`
        SELECT * FROM news_posts WHERE id = ?
      `).bind(id).first<{
        id: string
        created_by: string
        status: string
        slug: string
        title_en: string
      }>()

      if (!existingPost) {
        return c.json({ error: 'News post not found' }, 404)
      }

      // Check permissions (editors can only edit their own posts unless published)
      if (user.role === 'editor' && 
          existingPost.created_by !== user.userId && 
          existingPost.status !== 'published') {
        return c.json({ error: 'Not authorized to edit this post' }, 403)
      }

      // Generate slug if title_en is updated
      let slug = existingPost.slug
      if (data.title_en && !data.slug) {
        slug = generateSlug(data.title_en)
        
        // Check if new slug exists (excluding current post)
        const slugCheck = await db.prepare(`
          SELECT id FROM news_posts WHERE slug = ? AND id != ?
        `).bind(slug, id).first<{ id: string }>()

        if (slugCheck) {
          return c.json({ error: 'Generated slug already exists' }, 400)
        }
      } else if (data.slug) {
        slug = data.slug
        
        // Check if new slug exists (excluding current post)
        const slugCheck = await db.prepare(`
          SELECT id FROM news_posts WHERE slug = ? AND id != ?
        `).bind(slug, id).first<{ id: string }>()

        if (slugCheck) {
          return c.json({ error: 'Slug already exists' }, 400)
        }
      }

      // Build update query dynamically
      const updates: string[] = []
      const params: any[] = []

      // Handle optional fields
      if (data.title_fr !== undefined) {
        updates.push('title_fr = ?')
        params.push(data.title_fr || null)
      }
      if (data.title_rw !== undefined) {
        updates.push('title_rw = ?')
        params.push(data.title_rw || null)
      }
      if (data.excerpt_en !== undefined) {
        updates.push('excerpt_en = ?')
        params.push(data.excerpt_en || null)
      }
      if (data.excerpt_fr !== undefined) {
        updates.push('excerpt_fr = ?')
        params.push(data.excerpt_fr || null)
      }
      if (data.excerpt_rw !== undefined) {
        updates.push('excerpt_rw = ?')
        params.push(data.excerpt_rw || null)
      }
      if (data.body_en !== undefined) {
        updates.push('body_en = ?')
        params.push(data.body_en)
      }
      if (data.body_fr !== undefined) {
        updates.push('body_fr = ?')
        params.push(data.body_fr || null)
      }
      if (data.body_rw !== undefined) {
        updates.push('body_rw = ?')
        params.push(data.body_rw || null)
      }
      if (data.published_date !== undefined) {
        updates.push('published_date = ?')
        params.push(data.published_date || null)
      }

      // Always update these fields
      updates.push('updated_by = ?', 'updated_at = datetime("now")')
      params.push(user.userId)

      // Add slug and title_en if provided
      if (data.title_en) {
        updates.push('title_en = ?')
        params.push(data.title_en)
      }
      updates.push('slug = ?')
      params.push(slug)

      // Add id at the end for WHERE clause
      params.push(id)

      const query = `UPDATE news_posts SET ${updates.join(', ')} WHERE id = ?`
      await db.prepare(query).bind(...params).run()

      // Log audit
      await logAudit(db, user.userId, 'update', 'news_post', id, {
        title: data.title_en || existingPost.title_en,
        updated_fields: Object.keys(data)
      })

      // Return updated post
      const updatedPost = await db.prepare(`
        SELECT * FROM news_posts WHERE id = ?
      `).bind(id).first()

      return c.json(updatedPost)
    } catch (error) {
      console.error('Update news error:', error)
      return c.json({ error: 'Failed to update news post' }, 500)
    }
  }
)

// Submit for review
newsRouter.post(
  '/:id/submit-review',
  requireRole(['admin', 'editor']),
  async (c) => {
    const id = c.req.param('id')
    const user = c.get('user')
    const db = c.env.DB

    try {
      // Get existing post
      const existingPost = await db.prepare(`
        SELECT * FROM news_posts WHERE id = ?
      `).bind(id).first<{
        id: string
        created_by: string
        status: string
        title_en: string
      }>()

      if (!existingPost) {
        return c.json({ error: 'News post not found' }, 404)
      }

      // Check permissions (editors can only submit their own posts)
      if (user.role === 'editor' && existingPost.created_by !== user.userId) {
        return c.json({ error: 'Not authorized to submit this post' }, 403)
      }

      // Only draft posts can be submitted for review
      if (existingPost.status !== 'draft') {
        return c.json({ 
          error: `Cannot submit post with status "${existingPost.status}" for review` 
        }, 400)
      }

      // Update status to in_review
      await db.prepare(`
        UPDATE news_posts 
        SET status = 'in_review', updated_by = ?, updated_at = datetime('now')
        WHERE id = ?
      `).bind(user.userId, id).run()

      // Log audit
      await logAudit(db, user.userId, 'submit_review', 'news_post', id, {
        title: existingPost.title_en,
        from_status: 'draft',
        to_status: 'in_review'
      })

      return c.json({ 
        message: 'Post submitted for review successfully',
        status: 'in_review'
      })
    } catch (error) {
      console.error('Submit review error:', error)
      return c.json({ error: 'Failed to submit post for review' }, 500)
    }
  }
)

// Publish news post (admin only)
newsRouter.post(
  '/:id/publish',
  requireRole(['admin']),
  async (c) => {
    const id = c.req.param('id')
    const user = c.get('user')
    const db = c.env.DB

    try {
      // Get existing post
      const existingPost = await db.prepare(`
        SELECT * FROM news_posts WHERE id = ?
      `).bind(id).first<{
        id: string
        status: string
        title_en: string
        published_date: string | null
      }>()

      if (!existingPost) {
        return c.json({ error: 'News post not found' }, 404)
      }

      // Only in_review posts can be published
      if (existingPost.status !== 'in_review') {
        return c.json({ 
          error: `Cannot publish post with status "${existingPost.status}"` 
        }, 400)
      }

      // Set published_date to today if not set
      let publishedDate = existingPost.published_date
      if (!publishedDate) {
        publishedDate = new Date().toISOString().split('T')[0] // YYYY-MM-DD
      }

      // Update to published
      await db.prepare(`
        UPDATE news_posts 
        SET 
          status = 'published',
          published_at = datetime('now'),
          published_date = ?,
          updated_by = ?,
          updated_at = datetime('now')
        WHERE id = ?
      `).bind(publishedDate, user.userId, id).run()

      // Log audit
      await logAudit(db, user.userId, 'publish', 'news_post', id, {
        title: existingPost.title_en,
        from_status: 'in_review',
        to_status: 'published',
        published_date: publishedDate
      })

      return c.json({ 
        message: 'Post published successfully',
        status: 'published',
        published_at: new Date().toISOString(),
        published_date: publishedDate
      })
    } catch (error) {
      console.error('Publish error:', error)
      return c.json({ error: 'Failed to publish post' }, 500)
    }
  }
)

// Unpublish news post (admin only)
newsRouter.post(
  '/:id/unpublish',
  requireRole(['admin']),
  async (c) => {
    const id = c.req.param('id')
    const user = c.get('user')
    const db = c.env.DB

    try {
      // Get existing post
      const existingPost = await db.prepare(`
        SELECT * FROM news_posts WHERE id = ?
      `).bind(id).first<{
        id: string
        status: string
        title_en: string
      }>()

      if (!existingPost) {
        return c.json({ error: 'News post not found' }, 404)
      }

      // Only published posts can be unpublished
      if (existingPost.status !== 'published') {
        return c.json({ 
          error: `Cannot unpublish post with status "${existingPost.status}"` 
        }, 400)
      }

      // Update to draft and clear published_at
      await db.prepare(`
        UPDATE news_posts 
        SET 
          status = 'draft',
          published_at = NULL,
          updated_by = ?,
          updated_at = datetime('now')
        WHERE id = ?
      `).bind(user.userId, id).run()

      // Log audit
      await logAudit(db, user.userId, 'unpublish', 'news_post', id, {
        title: existingPost.title_en,
        from_status: 'published',
        to_status: 'draft'
      })

      return c.json({ 
        message: 'Post unpublished successfully',
        status: 'draft'
      })
    } catch (error) {
      console.error('Unpublish error:', error)
      return c.json({ error: 'Failed to unpublish post' }, 500)
    }
  }
)

export { newsRouter }