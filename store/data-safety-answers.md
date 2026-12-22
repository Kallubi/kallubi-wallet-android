# Google Play – Data safety form (Antworten-Entwurf / answer draft)

> Draft based on the code of build 1.0.4 / versionCode 10400 (store build: swap off, own-node broadcast off). The maintainer must re-check against the final listing before submitting. Google's form wording changes from time to time.

## Overview questions
| Question | Answer | Why |
|---|---|---|
| Does your app collect or share any of the required user data types? | **Yes** (see below) | The app sends public wallet addresses / transaction data to a third-party blockchain data service (and therefore the service sees the IP address). Declaring this is the conservative choice. |
| Is all of the user data collected by your app encrypted in transit? | **Yes** | HTTPS only. |
| Do you provide a way for users to request that their data is deleted? | **Not applicable / No** | The developer stores nothing about users. Data on the device is deleted by uninstalling or clearing app data. The provider only receives public blockchain data. (State this in the privacy policy – done in section 3/8.) |
| Account creation | **No account in the app** | |

## Data types
| Data type (Play category) | Collected? | Shared? | Optional? | Purpose | Notes |
|---|---|---|---|---|---|
| Financial info → **Other financial info** (public wallet addresses, transaction IDs, signed transactions) | **Yes** (leaves the device) | **No** – processed by a service provider on behalf of app function; not shared for third-party use | **Required** for balance/send | **App functionality** | Public blockchain data. Not linked to a name or account by Kallubi. |
| Device or other IDs / Location / IP | IP address is visible to the provider as part of every internet request. Play lists "IP address" under data collected only if you or your SDKs log it; the developer does not. Declare **"Not collected by the developer"**; mention provider in the privacy policy (done). | | | | Re-check this line with the maintainer's decision about naming the provider |
| Personal info (name, e-mail, address, phone…) | **No** | | | | |
| Photos / videos / audio | **No** | | | | Camera images are processed on-device to read QR codes, never stored or sent ("ephemeral, on-device processing"). |
| Contacts | **No** | | | | The in-app address book is typed by the user; it is not the phone contacts. |
| App activity / Web browsing | **No** | | | | |
| App info and performance (crash logs, diagnostics) | **No** | | | | No crash-reporting SDK. |
| Health / Messages / Calendar / Files | **No** | | | | File picker only opens an encrypted wallet file the user chooses (on-device). |

## Security practices (checkboxes)
- Data is encrypted in transit: **Yes**
- You can request data deletion: see above (**No** – nothing stored by developer)
- Committed to Play Families Policy: **No** (not for children)
- Security review badge (MASA): **No** – do not tick; no external review is planned.

## Ads
Contains ads: **No**. Advertising ID permission: none.

## Target audience and content
Target age: **18+ only**. Content rating questionnaire: finance/crypto, no violence, no user-generated content, no location sharing. Expect rating "Everyone" / PEGI 3 (finance apps may get "Teen" in some regions – accept what Google returns).
