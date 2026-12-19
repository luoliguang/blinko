import { userCaller } from '@server/routerTrpc/_app';
import { createTool } from '@mastra/core/tools';
import { z } from 'zod/v3';
import { resolveToolAccount } from '@server/lib/accountOperations';

export const deleteBlinkoTool = createTool({
  id: 'delete-blinko-tool',
  description: 'you are a blinko assistant,you can use api to delete blinko,save to database',
  //@ts-ignore
  inputSchema: z.object({
    ids: z.array(z.number()),
    token: z.string().optional().describe("internal use, do not pass!")
  }),
  execute: async ({ context, runtimeContext }) => {

    try {
      const caller = userCaller(await resolveToolAccount(context.token, runtimeContext?.get('accountId'), runtimeContext?.get('permissions')))
      const note = await caller.notes.trashMany({
        ids: context.ids
      })
      return true
    } catch (error) {
      console.log(error)
      return error.message
    }
  }
});