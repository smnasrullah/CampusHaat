/** The courier console's words: they load with the delivery screens (the main bundle has a size budget).
 *  Import this in every screen that uses a `courier.…` key. */
import i18n from 'i18next';
import bn from './courier.bn.json';
import en from './courier.en.json';

i18n.addResourceBundle('bn', 'translation', bn, true, true);
i18n.addResourceBundle('en', 'translation', en, true, true);
