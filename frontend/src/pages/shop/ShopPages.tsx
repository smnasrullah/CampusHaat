/** The shop console's pages (one chunk, loaded with /shop). */
import '@/i18n/shop';
import { ClipboardList, PlusCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router-dom';
import { LinkButton, PageHeader } from '@/components/ui';
import { SellForm } from '@/pages/user/SellForm';
import { ShopOverview } from './ShopOverview';
import { ShopInsights } from './Insights';
import { StockHistory, StockLevels } from './Inventory';
import { ShopQueue } from './Queue';

export function ShopHome() {
  const { t } = useTranslation();
  return (
    <div>
      <PageHeader title={t('shop.console')} actions={<div className="flex flex-wrap gap-2">
        <LinkButton to="/shop/orders" variant="secondary"><ClipboardList className="h-4 w-4" aria-hidden />{t('nav.shopOrders')}</LinkButton>
        <LinkButton to="/shop/sell"><PlusCircle className="h-4 w-4" aria-hidden />{t('shop.addListing')}</LinkButton>
      </div>} />
      <ShopOverview />
    </div>
  );
}

export const ShopOrders = () => <ShopQueue />;
export const ShopIncoming = () => <ShopQueue key="new" stage="new" />;
export const ShopPreparing = () => <ShopQueue key="preparing" stage="preparing" />;
export const ShopReady = () => <ShopQueue key="ready" stage="ready" />;
export const ShopDelivery = () => <ShopQueue key="delivery" stage="delivery" />;
export { ShopHistory } from './History';

export const ShopSell = SellForm;
export { ShopCategories } from './Categories';
export { ShopImport } from './Import';
export { ShopListings } from './Listings';
export const ShopStock = () => <StockLevels key="all" />;
export const ShopLowStock = () => <StockLevels key="low" low />;
export const ShopStockHistory = () => <StockHistory id={useParams().id!} />;
export const ShopSales = () => <ShopInsights key="sales" view="sales" />;
export const ShopTopItems = () => <ShopInsights key="items" view="items" />;
export const ShopCustomers = () => <ShopInsights key="customers" view="customers" />;
export { ShopHelp } from './Help';
export { ShopProfile, ShopStatus } from './Profile';
