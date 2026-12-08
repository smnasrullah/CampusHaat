/** The shop console's words: they load with the shop screens (the main bundle has a size budget).
 *  Import this in every screen that uses a key from shop.{en,bn}.json. */
import i18n from 'i18next';
import './index'; // sets i18next up: a screen may be the first thing a test or a chunk imports
import bn from './shop.bn.json';
import en from './shop.en.json';

i18n.addResourceBundle('bn', 'translation', bn, true, true);
i18n.addResourceBundle('en', 'translation', en, true, true);
