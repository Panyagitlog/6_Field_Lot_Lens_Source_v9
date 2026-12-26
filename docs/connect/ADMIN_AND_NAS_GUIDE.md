# DataHub Connect: administrator and NAS guide

## Before the first use

1. In **Settings, Workspace policy**, check the NAS root (`Z:\`) and the workspace (`Z:\WILP USER 9\DMCFS DataHub\`) on each computer. Connect creates the folder `Connect` inside the workspace.
2. Every employee who uses Connect needs **read, write, create and delete** rights in that `Connect` folder. Connect deletes only its own staging, presence and signal files.
3. Do not map the folder for people outside the company.
4. Check that the clocks of the computers and the NAS are correct. Connect shows the difference under **Activity, NAS and storage**.
5. Try it with two computers before the whole office uses it. See "Acceptance test" below.

The policy is stored on each computer. Set it on each one.

## Who can read what

| Place | Protection |
|---|---|
| Group in the application | Members only. The application checks this, also for search, files and reports |
| `Connect` folder on the NAS | Your NAS permissions. **Message files are not encrypted there.** Anyone with rights to the folder can read them in Windows Explorer |
| Local copy on a computer | Encrypted. The key is protected by Windows for the signed-in Windows user |

For this reason there are no one-to-one messages. To keep a group private from other employees, a server or separate NAS accounts and folders would be needed.

Super Admins do not see groups they do not belong to. They can see that something was sent, shared or removed, but not the text.

## Rights

**Settings, Workspace policy, Head Office permissions** has two rights that matter here:

- **Use DataHub Connect:** open the module.
- **View audit logs:** see the activity of all employees, file removals and security observations.

Only a Super Admin can publish announcements and create company channels.

## Activity of all computers

Turn on **Also write the audit log to the DataHub workspace** on each computer. Each computer then writes its own file under `Reports\Audit`. Records made earlier in the month or while the NAS was off are added automatically.

What you see comes from the computers themselves. An IP address shows where a request came from, not who sent it.

- **File removals** lists removals made in DataHub, with the backup. Deletions made in Windows Explorer can be traced only with auditing on the NAS, which is not connected to this application.
- **Security observations** are rule matches, not confirmed attacks. Set the limits in the workspace policy. Nobody is blocked automatically.

## Backup and repair

- **Check and repair** checks each event and shared file, and restores missing events that this computer still holds.
- **Back up to another disk** copies and verifies all conversations. Choose a disk that is not on this NAS. Run it again to add what is new. It does not run on a schedule.
- **Restore:** close the application on all computers, copy the backup folder back as `Connect` in the workspace, then start one computer and choose Check and repair.

A backup on the same NAS does not protect against losing the NAS or against ransomware. A restore on your NAS has not been tested yet.

## Acceptance test on your NAS

Use a test workspace, not the production folder.

1. Set the workspace of two computers to the same test folder and sign in with two accounts.
2. Send ten messages from each computer at the same time. Both must show 20 messages in the same order.
3. Note the delay. Windows can cache folder listings for several seconds.
4. Disconnect the network of one computer, write a message, reconnect. It must arrive once.
5. Send a file of about 1 GB and open it on the other computer.
6. Choose Check and repair on both. It must report no missing or damaged events.
7. Sign in with an account that has no rights in the folder. Connect must report that the NAS is not available.

## Removing Connect or going back

1. Turn off the right **Use DataHub Connect** to hide the module. No data is deleted.
2. To return to the earlier version, install the earlier installer. The `Connect` folder is ignored by it.
3. In the source code, the state before Connect is the Git tag `pre-datahub-connect`.
