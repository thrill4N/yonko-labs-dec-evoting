import type { VoterApi } from './client';
import { ApiError } from './client';

/**
 * In-browser stand-in for the backend, so every screen can be demoed before
 * the FastAPI service is ready. Demo inputs:
 *   PIN 1234                    accepted on the Terminal setup screen
 *   0000000000000               not on the register
 *   1111111111111               already voted
 *   2222222222222               registered in another province
 *   any other 13 digits         eligible (and then marked as voted)
 *   choose the Gold Party       the first send "drops", to show the retry screen
 */
const voted = new Set<string>();
const spentTokens = new Set<string>();
let dropNext = true;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const mockApi: VoterApi = {
  async setupTerminal(province, pin) {
    await wait(300);
    if (pin !== '1234') throw new ApiError('That PIN was not accepted.', 401);
    return { province, terminalToken: `mock-terminal-${province}` };
  },

  async checkIn(_session, idNumber) {
    await wait(400);
    if (idNumber === '0000000000000') return { ok: false, reason: 'not_registered' };
    if (idNumber === '1111111111111' || voted.has(idNumber)) return { ok: false, reason: 'already_voted' };
    if (idNumber === '2222222222222') return { ok: false, reason: 'wrong_province' };
    voted.add(idNumber); // check-in marks the voter, like the real atomic UPDATE
    return {
      ok: true,
      ballotToken: crypto.randomUUID(),
      expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
    };
  },

  async castBallot(_session, ballotToken, party) {
    await wait(500);
    if (party === 'gold' && dropNext) {
      dropNext = false;
      return { ok: false, kind: 'network' };
    }
    spentTokens.add(ballotToken); // a repeat of the same token is still "ok"
    return { ok: true };
  },

  async reportLostToken() {
    await wait(100);
  },
};
