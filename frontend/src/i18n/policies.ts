/** The long text of the help and policy pages. It is kept out of en.json / bn.json so that only those pages download it;
 *  the types make both languages have the same keys, and scripts/check-i18n.mjs checks it with the rest. */
import { useTranslation } from 'react-i18next';
import bn from './policies.bn.json';
import en from './policies.en.json';

const BN: typeof en = bn;

export function usePolicyText(): typeof en {
  const { i18n } = useTranslation();
  return i18n.language === 'en' ? en : BN;
}
