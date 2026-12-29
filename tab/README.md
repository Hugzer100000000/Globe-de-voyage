# The Tab

An offline drink log for the phone: tap a drink, it lands on the calendar.

- Counts standard drinks (about 10 g of alcohol: 25 cl of 5% beer) and shows the weekly total against the guide of 10.
- The log stays in the browser's local storage. The page's content security policy blocks connections to other sites.
- When any file changes, raise the number in the cache name in `sw.js` so installed copies update.
