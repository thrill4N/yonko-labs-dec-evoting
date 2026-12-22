import type { VoterApi } from './client';
import { ApiError } from './client';
import { PROVINCES } from '../types';
import { PARTY_IDS, REGISTERED_PER_PROVINCE, readStore, updateStore } from './mockStore';

/**
 * In-browser stand-in for the backend, so every screen can be demoed before
 * the FastAPI service is ready. Demo inputs:
 *   PIN 1234                    accepted on the Terminal setup screen
 *   0000000000000               not on the register
 *   1111111111111               already voted
 *   2222222222222               registered in another province
 *   any other 13 digits         eligible (and then marked as voted)
 *   choose the Gold Party       the first send "drops", to show the retry screen
 * Voting must be open (the dashboard's Open / Close voting buttons). A token
 * issued before closing can still be used until it expires.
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
    const { status } = readStore();
    if (status === 'not_open') return { ok: false, reason: 'voting_not_open' };
    if (status === 'closed') return { ok: false, reason: 'voting_closed' };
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

  async castBallot(session, ballotToken, party) {
    await wait(500);
    if (party === 'gold' && dropNext) {
      dropNext = false;
      return { ok: false, kind: 'network' };
    }
    // A repeat of the same token is still "ok" but is only counted once.
    if (!spentTokens.has(ballotToken)) {
      spentTokens.add(ballotToken);
      updateStore((s) => {
        s.tally[session.province][party] += 1;
      });
    }
    return { ok: true };
  },

  async reportLostToken() {
    await wait(100);
  },

  async electionStatus() {
    const { status, openedAt, closedAt } = readStore();
    return { status, openedAt, closedAt };
  },

  async finalResults() {
    await wait(300);
    const s = readStore();
    if (s.status !== 'closed' || !s.closedAt) throw new ApiError('Voting has not closed yet.', 403);
    return {
      closedAt: s.closedAt,
      provinces: PROVINCES.map((province) => {
        const parties = PARTY_IDS.map((party) => ({ party, votes: s.tally[province][party] }));
        return {
          province,
          registered: REGISTERED_PER_PROVINCE,
          votesCast: parties.reduce((n, r) => n + r.votes, 0),
          parties,
        };
      }),
    };
  },
};
