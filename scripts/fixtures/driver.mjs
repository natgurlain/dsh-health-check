// A plugin for the smoke test: runs DSH's own commands for the script, as the owner.
import { createServer } from 'node:http'
import { once } from 'node:events'

export const name = 'smoke-driver'
export const inject = ['typertGateway', 'connection']

export async function apply(ctx, config) {
  const peer = ctx.connection.createPeer({ principal: { kind: 'owner' } })
  ctx.effect(() => () => peer.dispose())
  const server = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    if (request.headers.authorization !== `Bearer ${config.token}`) { response.writeHead(403).end(); return }
    try {
      const { namespace, method, args } = JSON.parse(Buffer.concat(chunks).toString())
      response.end(JSON.stringify(await ctx.typertGateway.invoke({ namespace, method, args, peer, signal: AbortSignal.timeout(30_000) }) ?? null))
    } catch (error) {
      response.writeHead(500).end(String(error?.stack ?? error))
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  console.log(`smoke driver: http://127.0.0.1:${server.address().port}`)
  ctx.effect(() => () => new Promise((resolve) => server.close(resolve)))
}
