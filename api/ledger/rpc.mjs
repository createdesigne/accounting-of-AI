import { createLedgerHandler, createLedgerService } from '../../server/ledger.mjs';
import { createRedisLedgerStorage } from '../../server/ledger-storage.mjs';
import { createResearchParticipantAccess } from '../../server/research-participant-access.mjs';
import { createGeminiProvider } from '../../server/gemini.mjs';
import { vercelOrigins } from '../../server/vercel.mjs';
export default createLedgerHandler({
 service:createLedgerService({storage:createRedisLedgerStorage(process.env),env:process.env,access:createResearchParticipantAccess(process.env),providerFactory:createGeminiProvider}),
 allowedOrigins:vercelOrigins(process.env),
});
