/** Danışanın uçları (`/api/portal`). Kişi, davetle bağlandığı danışan kaydından başkasına ulaşamaz. */
import { idSchema, instantSchema } from '@diyetgo/shared'
import express, { Router, type Request, type Response } from 'express'
import { z } from 'zod'
import type { Db } from '../db/client'
import { ApiError, parse } from '../errors'
import { requestAppointment, slotsFor, withdrawRequest } from '../services/booking'
import { acceptInvite, addWeight, connectionFor, connectionsOf, inviteInfo, leave, portalData } from '../services/portal'
import type { Push } from '../services/push'

const tokenSchema = z.object({ token: z.string().regex(/^[0-9a-f]{64}$/, 'Davet bağlantısı eksik veya hatalı.') })
const requestSchema = z.object({ startsAt: instantSchema })

export function portalRoutes(db: Db, assertWritable: (authId: string) => Promise<unknown>, push: Push | null): Router {
  const router = Router()
  const json = express.json({ limit: '2kb' })
  const connection = (req: Request, res: Response) => connectionFor(db, res.locals.user.authId, parse(idSchema.toLowerCase(), req.params.id))
  /** Diyetisyenin aboneliği bitmişse danışan okur ama yazamaz; ödeme bilgisi danışana söylenmez. */
  const writable = async (authId: string) => {
    try {
      await assertWritable(authId)
    } catch (error) {
      if (error instanceof ApiError && error.code === 'restricted') throw new ApiError('restricted', 'Şu an kayıt eklenemiyor. Diyetisyeninizle görüşün.')
      throw error
    }
  }

  router.get('/', async (_req, res) => {
    const connections = await connectionsOf(db, res.locals.user.authId)
    res.json({ email: res.locals.user.email, connections: connections.map(({ id, dietitianName }) => ({ id, dietitianName })) })
  })
  router.post('/invite', json, async (req, res) => {
    res.json(await inviteInfo(db, parse(tokenSchema, req.body ?? {}).token))
  })
  router.post('/accept', json, async (req, res) => {
    res.json(await acceptInvite(db, res.locals.user, parse(tokenSchema, req.body ?? {}).token))
  })
  router.get('/:id', async (req, res) => {
    res.json(await portalData(db, await connection(req, res)))
  })
  router.delete('/:id', async (req, res) => {
    await leave(db, await connection(req, res))
    res.status(204).end()
  })
  router.post('/:id/weight', json, async (req, res) => {
    const target = await connection(req, res)
    await writable(target.dietitianAuthId)
    await addWeight(db, target, req.body?.weightKg)
    res.status(204).end()
  })
  router.get('/:id/slots', async (req, res) => {
    res.json({ slots: (await slotsFor(db, (await connection(req, res)).ownerId)).map((slot) => slot.startsAt) })
  })
  router.post('/:id/requests', json, async (req, res) => {
    const target = await connection(req, res)
    await writable(target.dietitianAuthId)
    await requestAppointment(db, push, target, parse(requestSchema, req.body ?? {}).startsAt)
    res.status(204).end()
  })
  router.delete('/:id/requests/:requestId', async (req, res) => {
    const { ownerId, clientId } = await connection(req, res)
    await withdrawRequest(db, ownerId, clientId, parse(idSchema.toLowerCase(), req.params.requestId))
    res.status(204).end()
  })
  router.use(() => {
    throw new ApiError('not_found', 'İstenen API adresi bulunamadı.')
  })
  return router
}
