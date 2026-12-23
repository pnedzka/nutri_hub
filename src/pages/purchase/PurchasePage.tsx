import { PackageSearch } from 'lucide-react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { Board } from './Board';
import { ProductReview } from './ProductReview';
import { ModuleTabs } from '../../components/ModuleTabs';
import { PageHeader } from '../../components/PageHeader';

/**
 * Purchase: the BID BUY board (the first and default tab, decision of 15.12.2026), the same tickets as a list
 * (16.12.2026: replaced "Bid sell proposals" with its old statuses), and products AI proposed (the catalogue every
 * match depends on).
 */
export function PurchasePage() {
  const tabs = [
    { to: '/purchase', label: 'BID board' },
    { to: '/purchase/list', label: 'Ticket list' },
    { to: '/purchase/products', label: 'Products to review' },
  ];
  return (
    <div className="space-y-6">
      <PageHeader title="Purchase" icon={PackageSearch}>
        The BID BUY board, the same tickets as a list, and products AI proposed.
      </PageHeader>
      <ModuleTabs label="Purchase" tabs={tabs} />
      <Routes>
        <Route index element={<Board />} />
        <Route path="list" element={<Board layout="list" />} />
        <Route path="products" element={<ProductReview />} />
        {/* The address of the proposals before 17.11.2026, kept for old links. */}
        <Route path="proposals" element={<Navigate to="/purchase/list" replace />} />
      </Routes>
    </div>
  );
}
