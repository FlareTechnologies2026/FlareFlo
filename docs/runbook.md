# Runbook

For when something is wrong. Commands run on the server. `production` can also be `dev`.

## Look

| What | How |
| --- | --- |
| Is it up? | `curl -s https://flareflo.flaretechnologies.in/api/health` |
| The programs | `sudo -iu flareflo pm2 status` |
| Logs, live | `sudo -iu flareflo pm2 logs flareflo-web` or `flareflo-worker` |
| Errors only | `sudo -iu flareflo pm2 logs flareflo-worker --raw --lines 500 --nostream \| jq -cR 'fromjson? \| select(.level >= 50)'` |
| One request | Every log line has a `requestId`. A background job has `job-` and its id. |
| Failed jobs | `/admin`, with "Try again" |

Logs hold ids and codes. They never hold tokens, email addresses, emails or deck texts. Keep it that way.

## Stop all email now

1. Set `/flareflo/production/SENDING_DISABLED` to `true` in Parameter Store, then `sudo flareflo-env production`. In a hurry: change the line in `/etc/flareflo/production.env`.
2. `sudo -iu flareflo flareflo-restart production`

The worker finishes the one email it is handing to Gmail. After that nothing goes out on any workspace: no sends, no drafts, no founders' club notices. People see "Email is stopped for now", and what they approve waits.

To start again, set it to `false` and do the same. Waiting emails go out one by one, within each workspace's daily limit. Club notices that came up meanwhile are not sent later. Those requests show in the app.

One workspace only: its owner can press "Pause sending" on the Approve messages page.

## Restart

`sudo -iu flareflo flareflo-restart production`

If health says `worker: down`, read the worker's log first. If it says `db: down`, check Atlas: is the cluster up, and is the Elastic IP still on the access list?

## Go back to the release before

```bash
sudo -iu flareflo
cd /srv/flareflo/production
ls -1 releases
ln -sfn /srv/flareflo/production/releases/NAME current.new && mv -T current.new current
flareflo-restart production
```

The next push to `main` installs the newest code again, so also revert the change in git.

## A workspace's Apollo key leaked

1. The founder deletes the key in Apollo (Settings > Integrations > API) and makes a new one. Only this really stops it.
2. In FlareFlo: Settings > Connected tools > Apollo > Disconnect, then connect the new key.
3. Look at the credits used in Apollo, for use that wasn't theirs.

## Change `ENCRYPTION_KEY`

It protects the Apollo keys and the Gmail and Zoho tokens in the database. Change it when someone who knew it leaves, or when it may have leaked. In that last case also treat the tokens as leaked: ask people to disconnect and connect their tools again.

1. Make the new key: `openssl rand -base64 32`. Save it in the password manager, next to the old one.
2. Stop both programs, so nothing is written with the old key: `sudo -iu flareflo pm2 stop flareflo-web flareflo-worker`. The site is down until step 5.
3. Put the new key in Parameter Store and run `sudo flareflo-env production`.
4. As the app's user, check first, then write. `read -rs` keeps the old key out of the shell history:

```bash
sudo -iu flareflo
cd /srv/flareflo/production/current
read -rs OLD_ENCRYPTION_KEY && export OLD_ENCRYPTION_KEY
node --env-file=/etc/flareflo/production.env dist/rotate-encryption-key.js
node --env-file=/etc/flareflo/production.env dist/rotate-encryption-key.js --write
unset OLD_ENCRYPTION_KEY
```

5. `flareflo-restart production`

You can run it again if it stopped halfway. If it names integrations that neither key opens, those people must connect that tool again. Keep the old key as long as you keep database backups from before the change.

## Other secrets

- **`AUTH_SECRET`:** change it and restart. Sign-ins that are under way fail once. Sessions are in the database, so people stay signed in. To sign everyone out, empty the `sessions` collection.
- **Google or Zoho client secret:** make a second one, change the setting, restart, then delete the old one.
- **Claude key:** make a new one, change the setting, restart, then delete the old one.
- **Database password:** change it in Atlas and in the setting right after each other, then restart.
- **Deploy key:** remove its line from `/home/flareflo/.ssh/authorized_keys`, then follow part 5 of [deploy.md](deploy.md).

## Someone asks to delete their data

The owner does it in Settings > Your data > Delete workspace. It deletes the workspace, its decks in S3 and its access to Gmail and Zoho. Database backups keep a copy until they expire. Their card in the founders' club is their own: "Leave the club" on Meet founders removes it.

## Restore the database

Restore a snapshot in Atlas into a **new** cluster and look at it first. Set `SENDING_DISABLED=true` before you point FlareFlo at it: emails that went out after the snapshot are "waiting" again in the restored copy, and would go out twice.
