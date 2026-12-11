import { requireActor } from '../../infrastructure/auth/actor'
import { listChecklistTemplates } from '../../modules/checklist/checklist.service'

export default defineEventHandler(async event => listChecklistTemplates(await requireActor(event)))
