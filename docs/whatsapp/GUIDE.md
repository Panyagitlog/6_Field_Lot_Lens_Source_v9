# WhatsApp Scheduler

Send the same message to chosen WhatsApp groups at a set time every day, or one message in bulk to people from an Excel list.

## Please read first

- The application works in WhatsApp Web as a person would. **WhatsApp does not officially allow automatic sending. It can limit or block the number.** Use an office number, short lists, and only groups and people who expect your message.
- WhatsApp can change its page at any time. The application then stops and shows an error instead of guessing. An update is needed in that case.
- The official WhatsApp Business service is the approved way for large lists. It is paid and is not used here.

## First use

1. Open **WhatsApp Scheduler**, read the notice and select **Continue**.
2. Select **Open WhatsApp**. On the phone open WhatsApp, **Linked devices**, **Link a device**, and scan the QR code.
3. Close the WhatsApp window. It stays ready in the background.

## A daily message to groups

1. Select **New message** and write the text. `{date}` and `{day}` become the day of sending.
2. Select **Get groups from WhatsApp**, then choose the groups (up to 100).
3. Set the time and the days, then **Save and turn on**. The switch on the list turns the alarm off and on.

**Once** sends on one date. **Save as draft** keeps the message without sending it.

## A bulk message to people from Excel

1. Select **New message**, then **People from Excel**, then **Choose an Excel list** (.xlsx, .xls, .csv).
2. The first sheet needs a column named **Mobile** (also Phone, WhatsApp or Contact No). Ten-digit Indian numbers get +91. Wrong and repeated numbers are left out and listed.
3. Add columns such as `{Name}` to the text. The sample shows the first person's message. A message with an empty value cannot be saved.
4. Select **Save and send now**, or **Once** to choose a date and time. Up to 200 people per message. People lists do not repeat daily.

The application waits 6 seconds between groups and 10 seconds between people. A list of 200 people takes about an hour. **Stop sending** ends it after the current chat.

## Results

| Result | Meaning |
|---|---|
| Sent | WhatsApp showed the message with its tick. |
| Not sent | Nothing was sent. The reason is shown. **Send to … not reached** tries only these again. |
| Please check | The message may have been sent. Look in WhatsApp. It is never repeated automatically. |

Groups are matched by their exact name. If two chats have the same name, nothing is sent there.

## At the planned time

- The computer must be on, with the application running and you signed in. When you close the window, choose **Keep running**: the application stays next to the clock.
- **Options** has *Start with Windows*, *Keep the computer awake* and *Send late* (15 minutes at first). After a longer delay the message is listed as missed, and you can send it by hand.
- A message goes out once per planned time, also after a crash or restart.

## Data

- Messages, numbers and history are stored on this computer, protected by the Windows account. Each employee has a separate list and WhatsApp link.
- The audit log holds the name of a message and the counts, never its text or numbers.
- The application reads chat names, the open chat's title and the message it has just sent. It does not collect conversations.
- Administrators can switch the application off under Settings, Workspace policy, **Use WhatsApp Scheduler**.

## Test status

Tested against a simulated page only (`tests/workspace/wa-site.cjs`): groups, look-alike names, admin-only groups, unconfirmed sends, bulk lists, the daily alarm, missed times, and a crash during sending. **Not tested with the live WhatsApp Web, a real phone or a real Windows PC.** First try: one draft to one test group of your own.
