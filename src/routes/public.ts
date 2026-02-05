import { Hono } from 'hono'
import { z } from 'zod'

const publicRouter = new Hono<{
  Bindings: {
    DB: D1Database
  }
}>()

// Get all published news posts (newest first)
publicRouter.get('/news', async (c) => {
  const db = c.env.DB

  try {
    const newsPosts = await db.prepare(`
      SELECT 
        id, slug, status, title_en, title_fr, title_rw,
        excerpt_en, excerpt_fr, excerpt_rw,
        published_date, created_at, published_at
      FROM news_posts
      WHERE status = 'published'
      ORDER BY published_at DESC, created_at DESC
    `).all()

    return c.json({ news_posts: newsPosts.results })
  } catch (error) {
    console.error('Get public news error:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// Get specific published news post by slug
publicRouter.get('/news/:slug', async (c) => {
  const slug = c.req.param('slug')
  const db = c.env.DB

  try {
    const newsPost = await db.prepare(`
      SELECT 
        id, slug, status, title_en, title_fr, title_rw,
        excerpt_en, excerpt_fr, excerpt_rw,
        body_en, body_fr, body_rw,
        published_date, created_at, published_at
      FROM news_posts
      WHERE slug = ? AND status = 'published'
    `).bind(slug).first()

    if (!newsPost) {
      return c.json({ error: 'News post not found' }, 404)
    }

    return c.json(newsPost)
  } catch (error) {
    console.error('Get news by slug error:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

export { publicRouter }