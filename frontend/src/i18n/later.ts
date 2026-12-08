/** Words that only screens loaded later show (report to admin, notification settings, leaving an account, the pickup
 *  counter, checkout, NID and profile): they travel with those screens, because the main bundle has a size budget. Import this in each of them. */
import i18n from 'i18next';
import './index'; // sets i18next up: a screen may be the first thing a test or a chunk imports
import bn from './later.bn.json';
import en from './later.en.json';

i18n.addResourceBundle('bn', 'translation', bn, true, true);
i18n.addResourceBundle('en', 'translation', en, true, true);
