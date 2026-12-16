import { Router } from 'express';
import { authenticateToken } from '../middleware/auth';
import { alertRecipient, pushConfig, removeDevice, saveDevice, validSubscription } from '../services/visitorAlerts';

const router = Router();
router.use(authenticateToken, async (req, res, next) => {
  const recipient = await alertRecipient();
  if (!recipient || recipient.id !== req.user!.userId) return res.sendStatus(403);
  res.setHeader('Cache-Control', 'no-store');
  next();
});
router.get('/', (_req, res) => {
  res.json({ publicKey: pushConfig()?.publicKey ?? null });
});
router.post('/', async (req, res) => {
  if (!pushConfig()) return res.sendStatus(503);
  if (!validSubscription(req.body)) return res.sendStatus(400);
  await saveDevice(req.user!.userId, req.body);
  res.sendStatus(204);
});
router.delete('/', async (req, res) => {
  if (typeof req.body?.endpoint !== 'string') return res.sendStatus(400);
  await removeDevice(req.user!.userId, req.body.endpoint);
  res.sendStatus(204);
});
export default router;
