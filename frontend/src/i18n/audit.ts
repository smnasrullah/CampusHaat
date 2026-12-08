/** Names of audit actions: only the admin screens show them, so they load with those screens (the main bundle has a
 *  size budget). Import this next to any `t(`auditAction.…`)`. */
import i18n from 'i18next';
import bn from './audit.bn.json';
import en from './audit.en.json';

i18n.addResourceBundle('bn', 'translation', bn, true, true);
i18n.addResourceBundle('en', 'translation', en, true, true);
