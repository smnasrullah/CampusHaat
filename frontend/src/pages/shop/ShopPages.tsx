/** The shop console's pages (one chunk, loaded with /shop). */
import '@/i18n/shop';
import { ClipboardList, PlusCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { LinkButton, PageHeader } from '@/components/ui';
import { SellForm } from '@/pages/user/SellForm';
import { ShopOverview } from './ShopOverview';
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
