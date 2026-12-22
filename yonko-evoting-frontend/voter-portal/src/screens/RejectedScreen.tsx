import { ArrowLeft, CircleAlert } from 'lucide-react';
import type { Province, RejectionReason } from '../types';

// Plain-language reasons (FR-1.3). The wrong-province message does not say
// where the ID is registered, so typing someone else's ID reveals nothing.
const MESSAGES: Record<RejectionReason, (p: Province) => { title: string; body: string }> = {
  not_registered: () => ({
    title: 'This ID number is not on the voter register',
    body: 'Check the number with the polling official. You can try again.',
  }),
  already_voted: () => ({
    title: 'This ID has already been used to vote',
    body: 'Each registered voter can vote once. Please speak to the polling official.',
  }),
  voting_not_open: () => ({
    title: 'Voting hasn’t opened yet',
    body: 'Please wait. This station will be ready once the election officials open voting.',
  }),
  voting_closed: () => ({
    title: 'The voting period has closed',
    body: 'No more votes can be cast. The results will appear on this screen.',
  }),
  wrong_province: (p) => ({
    title: 'You can’t vote at this terminal',
    body: `This ID is not registered in ${p}. Please vote at a terminal in the province where you are registered.`,
  }),
};

export function RejectedScreen({ reason, province, onBack }: { reason: RejectionReason; province: Province; onBack: () => void }) {
  const { title, body } = MESSAGES[reason](province);
  return (
    <div className="card">
      <CircleAlert className="alert-icon" size={56} strokeWidth={2.25} aria-hidden="true" />
      <h1 tabIndex={-1}>{title}</h1>
      <p className="lead">{body}</p>
      <button className="btn primary" type="button" onClick={onBack}>
        <ArrowLeft size={20} aria-hidden="true" />
        Back to start
      </button>
    </div>
  );
}
