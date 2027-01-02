const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const babel = require('@babel/core');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
process.env.EXPO_PUBLIC_GOOGLE_TRANSLATE_KEY = '';

// Exercise the actual offline lookup without starting Metro or mounting native views.
function load(file, extra = '') {
  const { code } = babel.transformSync(read(file) + extra, {
    configFile: false, babelrc: false,
    plugins: ['@babel/plugin-transform-react-jsx', '@babel/plugin-transform-modules-commonjs'],
  });
  const exports = {};
  new Function('exports', 'require', code)(exports, name => {
    if (name === 'react') return require(name);
    if (name.startsWith('./screenCopy/')) return require('../constants/' + name.slice(2));
    if (name.startsWith('../constants/')) return load(name.slice(3) + '.js');
    return {};
  });
  return exports;
}

const { translateText: tr, setAutoTranslateLanguage: change, translateChildren } =
  load('contexts/LanguageContext.js', '\nexport {translateText, setAutoTranslateLanguage}');
const { INDIAN_LANGUAGES } = load('constants/indianLanguages.js');
for (const { code } of INDIAN_LANGUAGES) {
  change(code);
  for (const label of ['Quick Menu', 'Settings', 'Change Language', 'Account', 'Preferences', 'Wallet', 'Select Language']) {
    assert.equal(tr(label) === label, code === 'en', code + ' ' + label);
  }
}
for (const code of ['hi', 'mr']) {
  change(code);
  for (const file of ['screens/QuickMenuScreen.js', 'pages/SettingsScreen.js']) {
    const source = read(file);
    assert.ok(source.includes('LocalizedText'));
    for (const match of source.matchAll(/(?:label|title|placeholder|subtitle)(?:=|: *)['"]([^'"]+)/g)) {
      assert.notEqual(tr(match[1]), match[1], code + ' ' + match[1]);
    }
  }
  assert.equal(tr('  ACCOUNT: '), '  ' + tr('Account') + ': ');
  assert.deepEqual(translateChildren(['Wallet', 5]), [tr('Wallet'), 5]);
  assert.equal(tr('https://example.com'), 'https://example.com');
}
change('en');
assert.equal(tr('Quick Menu'), 'Quick Menu');
console.log('Offline language switch checks passed');

// Check the actual policy copy, including long paragraphs and numbered headings.
const parser = require('@babel/parser');
const legal = parser.parse(read('pages/LegalPolicyScreen.js'), { sourceType: 'module', plugins: ['jsx'] });
const documents = legal.program.body.flatMap(n => n.declarations || []).find(d => d.id.name === 'documents').init;
const policyText = documents.properties.flatMap(({ value }) => value.properties.flatMap(({ key, value }) => {
  if (key.name === 'sections') return value.elements.flatMap(row => row.elements.map(cell => cell.value));
  return key.name === 'icon' ? [] : [value.value];
}));

// Labels, empty states and input examples from the Android screens.
const groups = [
  'Access all features quickly|Manage your account & preferences|My subscriptions|Join on Whatsapp|Update account and profile details|Dark Mode|People you blocked|Get Famous On The RTI|Rate this app|Contact our company|Request permanent deletion|Logout Account',
  "You haven't blocked anyone yet.|Tap to change photo (1 free change)|Edit Profile|First-time profile setup is free. Subsequent updates require a subscription.|Mobile Number|Bio|Write something about you|Admin Approval|Common User|My Posts|Premium Features|No posts yet.",
  'Refer & Earn|Referral Locked|Only members with a role or premium subscription receive a referral code. Your code will be generated after you subscribe.|Take Subscription',
  'Payment History|All|Role|Ads|E-Commerce|Quiz|Current Plans|Subscription Plan|Started|Ends|Expired|Active|Subscription Payments|All Status|Paid|Pending|Failed|payments|· Paid total ₹|No transaction records found yet.|Referral Commission|No records found.|Wallet Adjustments|Withdrawals',
  'My Advertisements|Buy Credits|Ad Credits|remaining|% left|1 credit per post · 1 credit per edit|Current Plan|Upgrade|credits purchased · ₹|Purchased|Your Ads ·|advertisements posted|No Ads Yet|Buy a credit plan to start advertising.|credits left|Post New Ad',
  'Ads Enquiries|Ecom Enquiries|Received|Sent|New Enquiry|Review|Closed|No enquiries received yet|New enquiries appear here. Call or WhatsApp moves them to Review.|You have not sent any ads / ecom enquiries yet|Enquiries you send on a product will appear here.',
  'Sell Product|Ecome (buy / sell)|1. Category|Select Category|2. What are you selling?|e.g. Laptop, mobile, sofa, washing machine|In Stock|Product is available. If you turn this off, buyers will see Out of Stock.|Price (₹)|Enter price amount|City|Enter your city / town|3. Select Photo or Video|Add photo or video of the product|Add Photo or Video|Description|Add more detail|Contact|Enter your contact number|Next',
  'My Ecom Product|Manage listings and enquiries|Welcome,|Your subscription marketplace dashboard|My Product|My Products (|Add Product|No products yet|Products you add on the Sell page will appear here.',
  'My Attempts|RTI Certification|All Quiz Attempts|You have not attempted any quiz yet.|Certification|My Certifications|Manage your certifications, track progress and download your records.|Attempts|Passed|Downloads|Subject|Choose|Test Type|Difficulty|N/A|Submit|Certification Records|No certification records found.|Complete a test to see your certification records here.',
  "Ads Subscription|Choose Your Ad Credit Plan|Credits are used to post and edit ads. 1 credit = 1 post or 1 edit.|No active subscription|You don't have an active subscription right now. Subscribe to unlock this feature.|Our Plans|No ad plans are available right now.|Ecom Subscription|Choose Your E-Commerce Plan|An active subscription is required to post a product on the Sell page.|No plans are available right now.",
  'Live Streaming|Live TV|Watch the active bulletin inside the app and keep a single channel on screen at a time.|Start Live|Live Player|No stream selected|Choose a valid live bulletin to begin playback.|Select an active stream to start playback.|Upcoming|Ended|Stream Records|No stream records found.|Newspapers|YYYY-MM-DD|Search|No newspapers available',
  'Upgrade Your Role|Choose Your Subscription Plan|Unlock more benefits, greater visibility and a stronger presence.|Our Premium Plans|Reset|State|District|Taluka|Village|No subscription plans are available for this location. Try changing the State / District / Taluka filter.|Quiz Subscription|Choose Your Quiz Plan|A subscription is required to attempt quizzes. Each plan gives you a fixed number of attempts.',
  'My Network|Total Members|Linked Members|Member Records|Search by name, ID, level...|Showing records:|No network data found yet.|Your Wallet|Manage your balance, credits and transactions|Total Balance|Wallet balance + commission|Total Credit|Amount received|Spent|Total Debit|Amount spent|Network|Total Commission|Expected from your network|View Your Transactions|Check your complete payment history, including credits, debits and more.|Go to Payment History',
  'Withdraw Earnings|Withdrawable Balance|Minimum withdrawal amount is ₹500.|1. Enter Withdrawal Amount|Available balance: ₹|Transfer full amount|2. Choose Payment Mode|Bank Transfer|Amount will be sent directly to your bank account|Amount will be sent to your UPI ID instantly|PAN Number|Required — a withdrawal request cannot be submitted without a PAN|e.g. ABCDE1234F|3. Bank Account Details|Add your bank name, account number and IFSC code|Account Holder Name|Bank Name — e.g. State Bank of India|Account Number (9–18 digits)|IFSC Code — e.g. SBIN0001234|Format: 4 letters + 0 + 6 alphanumeric|Submit Request',
  'My News|Live News|Current News Feed Records|Manage published updates and create a new article from here.|Total|Articles|Total Views|Total Shares|Search news, author...|Latest reports in one dedicated feed section.|No news records found.',
  'Add News|Share your report with everyone|Post As|Feed (Reel)|Write News Title|Enter news title...|Write Description For News|Write the full report description.|Enter description...|Select Report Type|Select report type...|Select Media Type|(optional)|None|Image|Video|File|Upload one video (up to 30 minutes). Large videos are compressed before upload.|Camera|Gallery',
  'Fill advertisement information below|How to advertise — watch this|Select Advertisement Photo or Video|Add photo or video of visiting card, shop, pamphlet, or poster|Add Advertisement Photo or Video (jpeg/png/mp4)|Add Video (mp4/mov/webm, max 10 MB)|Write Advertisement Title|Add a main headline for your promotion or advertisement|Eg. Best Electronics Shop in your area|Headline should not exceed 200 characters|Write Description For Advertisement|Add promotional message for this advertisment|Eg. We sell washing machines, air conditioner and televisions.|Promotion Message should not exceed 2000 characters|Redirect users on advertisement banner click to:',
  'My RTI Profile|On clicking the banner, users will directly reach to your profile|My Website|On clicking the banner, users will be directly sent to your website|My Shop|On clicking the banner, users will be directly sent to your online shop|Lead Form|On clicking the banner, users can fill out a form you created.|My Whatsapp Number|On clicking the banner, users will be able to message you on whatsapp|Enter whatsapp number|Eg. 9999999999|Allow people to call you|A call button will be shown under your advertisement|Starting date of promotion|Post Advertisement',
  'Tap to go live or watch now|Advertisement Post|Advertisement Subscription Plans|Advertisement Dashboard|Refer|Withdraw|Subscription Plans|My Subscription|Quiz Subscription Plans|Ads Subscription Plans|Ecom Subscription Plans',
];
const labels = new Set([...policyText, ...groups.flatMap(group => group.split('|'))]);
const missing = [];
for (const { code } of INDIAN_LANGUAGES) {
  change(code);
  for (const text of labels) {
    const output = tr(text);
    if (!output.trim() || (output === text) !== (code === 'en')) missing.push([code, text]);
  }
  for (const identifier of ['SBIN0001234', 'ABCDE1234F', '9999999999', 'name@upi']) {
    assert.ok(tr('e.g. ' + identifier).includes(identifier), code + ' ' + identifier);
  }
  for (const literal of ['₹500.', 'YYYY-MM-DD', '9–18', 'jpeg/png/mp4', '10 MB']) {
    assert.ok(tr([...labels].find(s => s.includes(literal))).includes(literal), code + ' ' + literal);
  }
}
assert.deepEqual(missing, []);
change('kn');
assert.match(tr('Edit Profile'), /[\u0c80-\u0cff]/);
assert.equal(tr('Price (₹)'), tr('Price') + ' (₹)');
change('en');
console.log(labels.size + ' screen strings checked across ' + INDIAN_LANGUAGES.length + ' languages');
