/** The shop's "My listings": the shared page, with stock edited in place and the way to history and CSV. */
import '@/i18n/shop';
import { FileSpreadsheet, History } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { LinkButton } from '@/components/ui';
import { MyListingsPage, type ShopExtras } from '@/pages/user/MyListings';
import { StockInput } from './StockFields';

export function ShopListings() {
  const { t } = useTranslation();
  const extras: ShopExtras = {
    stock: (l) => <StockInput item={l} />,
    menu: (l, className) => <Link to={`/shop/inventory/${l.id}`} className={className}><History className="h-4 w-4" aria-hidden />{t('shop.inv.historyTitle')}</Link>,
    header: <LinkButton to="/shop/import" variant="secondary"><FileSpreadsheet className="h-4 w-4" aria-hidden />{t('shop.imp.link')}</LinkButton>,
  };
  return <MyListingsPage base="/shop" shop={extras} />;
}
