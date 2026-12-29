import { useConfirm } from '../lib/confirm';
import { Button } from './Button';
import { Dialog } from './Dialog';

/** Shows the question of askConfirm() (src/lib/confirm.ts); mounted once in App. */
export function ConfirmHost() {
  const { request, answer } = useConfirm();
  if (!request) return null;
  return (
    <Dialog
      title={request.title}
      onClose={() => answer(false)}
      footer={
        <>
          <Button variant="secondary" onClick={() => answer(false)}>{request.cancelLabel}</Button>
          <Button data-autofocus variant={request.danger ? 'danger' : 'primary'} onClick={() => answer(true)}>
            {request.confirmLabel}
          </Button>
        </>
      }
    >
      {request.message && <p className="whitespace-pre-line">{request.message}</p>}
      {request.points.length > 0 && (
        <dl className="divide-y divide-gray-100">
          {request.points.map((point) => (
            <div key={point.label} className="py-2.5 first:pt-0">
              <dt className="font-semibold text-gray-900">{point.label}</dt>
              {point.lines.map((line) => <dd key={line} className="mt-0.5 [overflow-wrap:anywhere]">{line}</dd>)}
            </div>
          ))}
        </dl>
      )}
      {request.warning && <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-amber-800">{request.warning}</p>}
    </Dialog>
  );
}
