import { z } from 'zod'
import { requireActor } from '../../infrastructure/auth/actor'
import { deleteChecklistTemplate } from '../../modules/checklist/checklist.service'

export default defineEventHandler(async event => deleteChecklistTemplate(await requireActor(event), z.uuid().parse(getRouterParam(event, 'id'))))
