import { Navigate, Route, Routes } from 'react-router-dom';
import { Board } from './Board';
import { ProductReview } from './ProductReview';
import { Proposals } from './Proposals';
import { ModuleTabs } from '../../components/ModuleTabs';
import { PageHeader } from '../../components/PageHeader';

/**
 * Purchase Manager: the BID BUY board (the first and default tab, decision of 15.12.2026), the same cards as a list
 * with status filters, and products AI proposed (the catalogue every match depends on).
 */
export function PurchasePage() {
  const tabs = [
    { to: '/purchase', label: 'BID board' },
    { to: '/purchase/list', label: 'Bid sell proposals' },
    { to: '/purchase/products', label: 'Products to review' },
  ];
  return (
    <div className="space-y-6">
      <PageHeader title="Purchase Manager" />
      <ModuleTabs label="Purchase Manager" tabs={tabs} />
      <Routes>
        <Route index element={<Board />} />
        <Route path="list" element={<Proposals />} />
        <Route path="products" element={<ProductReview />} />
        {/* The address of the proposals before 17.11.2026, kept for old links. */}
        <Route path="proposals" element={<Navigate to="/purchase/list" replace />} />
      </Routes>
    </div>
  );
}
