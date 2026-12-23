import { useEffect, useState } from 'react';
import { Download, Paperclip, Search } from 'lucide-react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useExtraCrumbs, usePageHead } from '../../lib/breadcrumbs';
import { money } from '../../../shared/contractsApi.ts';
import {
  archiveDate,
  archiveLineTotal,
  filled,
  type ArchiveContract,
  type ArchiveDate,
  type ArchiveItem,
  type ArchiveList as List,
  type ArchiveParty,
} from '../../../shared/contractsArchive.ts';
import { Button } from '../../components/Button';
import { Input } from '../../components/Input';
import { api } from '../../lib/api';
import { CONTRACTS_API, shortDate, useSetup } from './common';
import { Section } from './ui';
import { downloadArchivePdf } from './archivePdf';
import { Loading } from '../../components/States';

// "Archive (old intranet)": contracts from the old intranet, read only. They stay in the intranet's shape (see
// shared/contractsArchive.ts); nothing here can be changed or signed.

const typeName = (type: string) => (type === 'S' ? 'Sales' : type === 'P' ? 'Purchase' : type);
const day = (value: ArchiveDate) => {
  const iso = archiveDate(value);
  return iso ? shortDate(iso) : '';
};
const select = 'min-h-11 sm:min-h-0 rounded-lg border border-gray-200 bg-white px-3 py-2 text-base sm:text-sm text-gray-900';

function OldStatus({ status, archived }: { status: string; archived: boolean }) {
  return (
    <span className="inline-flex items-center rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-medium text-gray-700 whitespace-nowrap">
      {status || 'Unknown'}
      {archived ? ' · archived' : ''}
    </span>
  );
}

export function ArchiveList() {
  // The month filter of the contract list links here with the type and year of that month.
  const [params] = useSearchParams();
  const [q, setQ] = useState('');
  const [type, setType] = useState(['S', 'P'].includes(params.get('type') ?? '') ? (params.get('type') as string) : '');
  const [owner, setOwner] = useState('');
  const [year, setYear] = useState(/^\d{4}$/.test(params.get('year') ?? '') ? (params.get('year') as string) : '');
  const [list, setList] = useState<List | null>(null);
  const [more, setMore] = useState<ArchiveItem[]>([]);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const filters = `&q=${encodeURIComponent(q.trim())}&type=${type}&owner=${encodeURIComponent(owner)}&year=${year}`;

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api<List>(`${CONTRACTS_API}&view=archive${filters}`, { signal: controller.signal })
        .then((l) => {
          setList(l);
          setMore([]);
          setError('');
        })
        .catch((e: Error) => e.name !== 'AbortError' && setError(e.message));
    }, q ? 300 : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [filters, q]);

  const items = list ? [...list.items, ...more] : [];

  async function loadMore() {
    setLoadingMore(true);
    try {
      const next = await api<List>(`${CONTRACTS_API}&view=archive${filters}&offset=${items.length}`);
      setMore((m) => [...m, ...next.items]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-500">
        Contracts from the old intranet, for reference only. They cannot be changed or signed here. New contracts are made in this module.
      </p>
      <Input
        aria-label="Search the archive"
        placeholder="Search everything: number, company, product, buyer, delivery, invoice…"
        leftIcon={<Search size={16} />}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        className="text-base sm:text-sm"
      />
      <div className="flex flex-wrap gap-2">
        <select aria-label="Type" className={select} value={type} onChange={(e) => setType(e.target.value)}>
          <option value="">Sales and purchase</option>
          <option value="S">Sales</option>
          <option value="P">Purchase</option>
        </select>
        {list && list.owners.length > 1 && (
          <select aria-label="Trader" className={select} value={owner} onChange={(e) => setOwner(e.target.value)}>
            <option value="">All traders</option>
            {list.owners.map((o) => (
              <option key={o} value={o}>{o}</option>
            ))}
          </select>
        )}
        {list && list.years.length > 0 && (
          <select aria-label="Year" className={select} value={year} onChange={(e) => setYear(e.target.value)}>
            <option value="">All years</option>
            {list.years.map((y) => (
              <option key={y} value={y}>{y}</option>
            ))}
          </select>
        )}
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      {list && !items.length && <p className="py-8 text-center text-sm text-gray-500">No old contracts match.</p>}
      {items.length > 0 && (
        <ul className="bg-white rounded-xl shadow-sm border border-gray-100 divide-y divide-gray-100">
          {items.map((c) => (
            <li key={c.id}>
              <Link to={`/contracts/archive/${encodeURIComponent(c.id)}`} className="flex flex-wrap sm:flex-nowrap items-center gap-x-4 gap-y-1 px-4 sm:px-6 py-3 hover:bg-gray-50">
                <div className="min-w-0 basis-full sm:flex-1 sm:basis-0">
                  <p className="font-medium text-gray-900 truncate">{c.companyName || 'No company'}</p>
                  <p className="text-xs text-gray-500 truncate">
                    {c.id} · {typeName(c.type)}{c.ownerName ? ` · ${c.ownerName}` : ''}{c.submissionDate ? ` · ${shortDate(c.submissionDate)}` : ''}
                  </p>
                  {c.products && <p className="text-xs text-gray-500 truncate">{c.products}</p>}
                </div>
                <p className="flex-1 text-sm font-medium text-gray-900 whitespace-nowrap sm:w-36 sm:flex-none sm:text-right">{money(Number(c.amount), c.currency)}</p>
                <span className="sm:w-44 sm:shrink-0"><OldStatus status={c.status} archived={c.archived} /></span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {list && list.total > items.length && (
        <div className="flex flex-col items-center gap-2">
          <p className="text-xs text-gray-500">Showing {items.length} of {list.total}.</p>
          <Button variant="secondary" className="min-h-11 sm:min-h-0" isLoading={loadingMore} onClick={loadMore}>
            Show more
          </Button>
        </div>
      )}
    </div>
  );
}

function Rows({ rows }: { rows: [string, string | null | undefined][] }) {
  const shown = rows.filter(([, v]) => filled(v));
  if (!shown.length) return <p className="text-sm text-gray-500">Nothing filled in.</p>;
  return (
    <dl className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] sm:grid-cols-[12rem_1fr] gap-x-4 gap-y-2.5 sm:gap-y-1.5 text-sm">
      {shown.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-gray-500">{label}</dt>
          <dd className="text-gray-900 break-words">{filled(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

const address = (p: ArchiveParty | null | undefined) =>
  p ? [filled(p.street), [filled(p.postalCode), filled(p.city)].filter(Boolean).join(' '), filled(p.countryCode)].filter(Boolean).join(', ') : '';
const person = (p: ArchiveParty | null | undefined) =>
  p ? [filled(p.contactPersonFirstName), filled(p.contactPersonLastName)].filter(Boolean).join(' ') + (filled(p.contactPersonPosition) ? ` (${filled(p.contactPersonPosition)})` : '') : '';

export function ArchiveDetail() {
  const { id = '' } = useParams();
  const [contract, setContract] = useState<ArchiveContract | null>(null);
  const [error, setError] = useState('');
  const [pdfError, setPdfError] = useState('');
  const [making, setMaking] = useState(false);
  // Download as PDF (contracts-archive-pdf, Paweł 17.12.2026: administration and administrators).
  const archivePdf = Boolean(useSetup()?.me.archivePdf);

  useEffect(() => {
    const controller = new AbortController();
    api<{ contract: ArchiveContract }>(`${CONTRACTS_API}&view=archiveOne&id=${encodeURIComponent(id)}`, { signal: controller.signal })
      .then((r) => setContract(r.contract))
      .catch((e: Error) => e.name !== 'AbortError' && setError(e.message));
    return () => controller.abort();
  }, [id]);

  useExtraCrumbs([{ to: '/contracts/archive', label: 'Archive (old intranet)' }]);
  usePageHead(contract ? [contract.companyName, contract.id].filter(Boolean).join(' · ') : undefined, 'From the old intranet, read only');
  if (error) return <p className="text-sm text-red-600">{error}</p>;
  if (!contract) return <Loading />;

  const c = contract;
  const pay = c.paymentTerms;
  async function downloadPdf() {
    setMaking(true);
    setPdfError('');
    try {
      await downloadArchivePdf(c);
    } catch (e) {
      setPdfError((e as Error).message);
    } finally {
      setMaking(false);
    }
  }
  const party = c.type === 'P' ? 'Seller' : 'Buyer';
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <OldStatus status={c.status} archived={c.archived} />
        {archivePdf && (
          <Button variant="secondary" className="min-h-11 sm:min-h-0 inline-flex items-center gap-1.5 sm:ml-auto" isLoading={making} onClick={downloadPdf}>
            <Download size={16} />
            Download PDF
          </Button>
        )}
      </div>
      {pdfError && <p className="text-sm text-red-600">{pdfError}</p>}

      <Section title="Contract">
        <Rows
          rows={[
            ['Type', typeName(c.type)],
            ['Trader', c.ownerName],
            ['Submission date', c.submissionDate ? shortDate(c.submissionDate) : ''],
            ['Total net', money(Number(c.amount), c.currency)],
            ['Represented by', c.representative],
            ['Signed by the representative', c.signedByRepresentative === null ? '' : c.signedByRepresentative ? 'Yes' : 'No'],
            ['Linked contract', c.linkedContractId],
            ['Proforma invoice', c.proformaInvoiceNumber],
            ['VAT invoice', c.vatInvoiceNumber],
            ['Shipment date', day(c.shipmentDate)],
          ]}
        />
      </Section>

      <Section title={party}>
        <Rows
          rows={[
            ['Company name', c.buyer?.companyName],
            ['VAT ID', c.buyer?.vatId],
            ['Address', address(c.buyer)],
            ['Contact person', person(c.buyer)],
            ['E-mail', c.buyer?.email],
            ['Phone', c.buyer?.phone],
          ]}
        />
      </Section>

      <Section title="Products">
        {c.lines.length ? (
          <ul className="divide-y divide-gray-100 -my-2">
            {c.lines.map((line, i) => {
              const total = archiveLineTotal(line);
              return (
                <li key={i} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2 text-sm">
                  <div className="min-w-0">
                    <p className="font-medium text-gray-900">{filled(line.productName) || 'Product'}{filled(line.productGrade) ? ` · ${filled(line.productGrade)}` : ''}</p>
                    <p className="text-gray-500">
                      {filled(line.quantity)} {filled(line.unit)}
                      {filled(line.unitPrice) ? ` × ${filled(line.unitPrice)} ${filled(line.currency) || c.currency}/${filled(line.priceUnit) || filled(line.unit)}` : ''}
                    </p>
                  </div>
                  {total !== null && <p className="font-medium text-gray-900 whitespace-nowrap">{money(total, filled(line.currency) || c.currency)}</p>}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-gray-500">No products.</p>
        )}
      </Section>

      <Section title="Delivery">
        <Rows
          rows={[
            ['Incoterms', c.delivery?.deliveryBasis],
            ['By air', c.delivery?.byAir ? 'Yes' : ''],
            ['Address', address(c.delivery)],
            ['Delivery from', day(c.delivery?.dateFrom)],
            ['Delivery to', day(c.delivery?.dateTo)],
            ['Contact person', person(c.delivery)],
            ['Contact e-mail', c.delivery?.contactPersonEmail],
            ['Contact phone', c.delivery?.contactPersonPhone],
            ['Instructions', c.delivery?.instructions],
          ]}
        />
      </Section>

      <Section title="Payment">
        <Rows
          rows={[
            ['Payment', pay?.paymentType],
            ['Prepayment due', day(pay?.prepaymentDetails?.prepaymentDueDate)],
            ['Payment due', day(pay?.deferredPaymentDetails?.paymentDueDate)],
            ['Days from the invoice date', filled(pay?.deferredPaymentDetails?.daysFromInvoiceDate)],
            ['Factoring', pay?.usesFactoring ? 'Yes' : ''],
            ['Notes', pay?.additionalPaymentNotes],
            ['Documents', (c.requiredDocuments ?? []).join(', ')],
          ]}
        />
      </Section>

      {(c.packingLists ?? []).length > 0 && (
        <Section title="Packing lists (intranet)">
          <ul className="divide-y divide-gray-100 -my-2">
            {(c.packingLists ?? []).map((pl, i) => (
              <li key={pl.number ?? i} className="py-2 text-sm space-y-0.5">
                <p className="font-medium text-gray-900">
                  {filled(pl.number) || 'Packing list'}
                  <span className="font-normal text-gray-500">
                    {day(pl.shipmentDate) ? ` · shipped ${day(pl.shipmentDate)}` : ''}
                    {pl.signed ? ` · signed${filled(pl.signedBy) || filled(pl.signatory) ? ` by ${filled(pl.signedBy) || filled(pl.signatory)}` : ''}` : ' · not signed'}
                  </span>
                </p>
                <p className="text-gray-700">{pl.products.map((p) => [filled(p.productName), filled(p.quantity), filled(p.unit)].filter(Boolean).join(' ')).join(', ')}</p>
                {(filled(pl.proformaInvoiceNumber) || filled(pl.vatInvoiceNumber)) && (
                  <p className="text-gray-500">
                    {[filled(pl.proformaInvoiceNumber) && `Proforma ${filled(pl.proformaInvoiceNumber)}`, filled(pl.vatInvoiceNumber) && `Invoice ${filled(pl.vatInvoiceNumber)}`].filter(Boolean).join(' · ')}
                  </p>
                )}
                {filled(pl.notes) && <p className="text-gray-500 whitespace-pre-line">{filled(pl.notes)}</p>}
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title="Attachments">
        {c.attachments.length ? (
          <ul className="space-y-2">
            {c.attachments.map((a) => (
              <li key={a.url} className="text-sm">
                <a href={a.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 min-h-11 sm:min-h-0 link break-all">
                  <Paperclip size={14} className="shrink-0" />
                  {a.fileName || 'File'}
                </a>
                <span className="text-gray-500">
                  {a.type ? ` · ${a.type}` : ''}
                  {a.uploadedBy ? ` · ${a.uploadedBy}` : ''}
                  {a.uploadedAt ? ` · ${shortDate(a.uploadedAt)}` : ''}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-gray-500">No attachments in the intranet.</p>
        )}
      </Section>
    </div>
  );
}
