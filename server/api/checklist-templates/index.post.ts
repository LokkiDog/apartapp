import { requireActor } from '../../infrastructure/auth/actor'
import { createChecklistTemplate } from '../../modules/checklist/checklist.service'

export default defineEventHandler(async event => createChecklistTemplate(await requireActor(event), await readBody(event)))
