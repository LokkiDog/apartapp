import { z } from 'zod'
import { requireActor } from '../../infrastructure/auth/actor'
import { updateChecklistTemplate } from '../../modules/checklist/checklist.service'

export default defineEventHandler(async event => updateChecklistTemplate(await requireActor(event), z.uuid().parse(getRouterParam(event, 'id')), await readBody(event)))
