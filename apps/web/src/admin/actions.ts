/** What the actions of the audit log are called on the screen. */
const SAY: Record<string, string> = {
  'auth.login': 'Signed in', 'auth.login_failed': 'Wrong password at sign-in', 'auth.code_failed': 'Wrong code at sign-in', 'auth.password_changed': 'Changed the password',
  'auth.two_step_on': 'Switched on two-step login', 'auth.two_step_off': 'Switched off two-step login', 'auth.two_step_required': 'Changed who needs two-step login', 'auth.recovery_codes_renewed': 'Made new recovery codes',
  'setup.super_admin_created': 'Created the first admin', 'user.created': 'Added a user', 'user.updated': 'Changed a user',
  'secret.set': 'Saved a key', 'secret.deleted': 'Deleted a key', 'connector.enabled': 'Switched on a connection', 'connector.disabled': 'Switched off a connection', 'connector.created': 'Added a connection', 'connector.updated': 'Changed a connection',
  'connector.deleted': 'Deleted a connection', 'connector.imported': 'Imported a connection', 'connector.exported': 'Exported a connection', 'connector.rolled_back': 'Went back to an older version of a connection', 'connector.postback_token_rotated': 'Made a new postback address',
  'payments.stripe_key_set': 'Saved the Stripe key', 'payments.stripe_webhook_secret_set': 'Saved the Stripe webhook secret', 'payments.stripe_secret_deleted': 'Deleted a Stripe key',
  'mail.token_set': 'Saved the email token', 'mail.token_deleted': 'Deleted the email token', 'mail.setup_updated': 'Changed the email settings', 'mail.test_sent': 'Sent a test email', 'mail.sent': 'Sent an email',
  'protection.updated': 'Changed the bot protection', 'protection.secret_set': 'Saved the bot protection key', 'protection.secret_deleted': 'Deleted the bot protection key', 'protection.tested': 'Tested the bot protection',
  'backup.connected': 'Connected the backups', 'backup.disconnected': 'Disconnected the backups', 'backup.settings': 'Changed the backup settings', 'backup.key_set': 'Saved a recovery key', 'backup.run': 'Made a backup',
  'booking.passport_viewed': 'Looked at a passport picture', 'booking.request-complete': 'Completed a booking request', 'booking.request-order': 'Booked a request at the supplier', 'booking.request-check': 'Checked the price of a request', 'booking.travellers': 'Looked at the travellers', 'booking.refund': 'Refunded a booking', 'booking.cancel': 'Cancelled a booking', 'booking.note': 'Wrote a note on a booking',
  'content.updated': 'Changed the website content', 'settings.updated': 'Changed the settings', 'selling.updated': 'Changed the selling settings', 'settings.deploy_hook_set': 'Saved the deploy hook', 'settings.deploy_hook_removed': 'Removed the deploy hook', 'site.rebuild_triggered': 'Built the website again',
  'crm.contact_created': 'Added a customer', 'crm.contact_updated': 'Changed a customer', 'crm.contact_erased': 'Erased a customer', 'crm.exported': 'Exported the customers', 'lead.updated': 'Changed a WhatsApp request',
  'visa_request.updated': 'Changed a visa request', 'visa_request.travellers_viewed': 'Looked at the travellers of a visa request', 'visa_request.deleted': 'Deleted a visa request', 'tamreer.sign_in_test': 'Tested the Tamreer sign-in',
  'accounting.entry_posted': 'Posted a journal entry', 'accounting.entry_reversed': 'Reversed a journal entry', 'accounting.account_created': 'Added an account', 'accounting.account_updated': 'Changed an account',
};
export function actionName(action: string): string {
  const words = action.replace(/[._-]/g, ' ');
  return SAY[action] ?? words[0].toUpperCase() + words.slice(1);
}
