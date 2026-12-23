# Runbook

For when something is wrong. How it all fits together is in [deploy/README.md](../deploy/README.md).

Commands run on the server. There is no SSH: open a shell with EC2 > the instance > Connect > Session Manager. "Run Deploy" means GitHub > Actions > Deploy > Run workflow, on `main`.

## Look

| What | How |
| --- | --- |
| Is it up? | `curl -s https://flareflo.flaretechnologies.in/api/health` |
| The programs | `sudo docker ps` |
| Logs | `sudo docker logs flareflo-web-1 --tail 100`, the same for `flareflo-worker-1` and `flareflo-caddy-1`. Add `-f` to follow. |
| Errors only | `sudo docker logs flareflo-worker-1 --tail 500 2>&1 \| jq -cR 'fromjson? \| select(.level >= 50)'` |
| A deploy that failed | `sudo cat /opt/flareflo/last-failure.log` |
| The version that runs | `sudo cat /opt/flareflo/.last_good_tag` |
| One request | Every log line has a `requestId`. A background job has `job-` and its id. |
| Failed jobs | `/admin`, with "Try again" |

Logs hold ids and codes. They never hold tokens, email addresses, emails or deck texts. Keep it that way. A deploy starts new containers, so the logs from before it are gone.

## Apply a changed setting

The settings are in Parameter Store, under `/flareflo/production/`. The programs only get them from a deploy; a restart is not enough.

1. Change the parameter in the AWS console.
2. On the server, see which version runs: `sudo cat /opt/flareflo/.last_good_tag`
3. Run Deploy with `image_tag` set to that version. It takes about 3 minutes.

If the site doesn't come back, the new setting is wrong. The deploy can't undo that by itself: correct the parameter and run Deploy again.

## Stop all email now

1. **At once:** `sudo docker stop -t 45 flareflo-worker-1`. Only the worker sends email. It finishes the one it is handing to Gmail, and then nothing goes out. The site stays up, but nothing runs in the background, and the health check says `worker: down`.
2. **To keep it off:** set `SENDING_DISABLED` to `true` and [apply it](#apply-a-changed-setting). Do this before any other deploy, because every deploy starts the worker again.

If 3 minutes is soon enough, step 2 alone will do. With `SENDING_DISABLED` on, nothing goes out on any workspace: no sends, no drafts, no founders' club notices. The rest works. People see "Email is stopped for now", and what they approve waits.

To start again, set it to `false` and apply it. After step 1 alone, `sudo docker start flareflo-worker-1` is enough. Waiting emails go out one by one, within each workspace's daily limit. Club notices that came up while `SENDING_DISABLED` was on are not sent later. Those requests show in the app.

One workspace only: its owner can press "Pause sending" on the Approve messages page.

## Restart

```bash
sudo docker restart flareflo-web-1
sudo docker restart -t 45 flareflo-worker-1
```

This doesn't read changed settings.

If health says `worker: down`, read the worker's log first. If it says `db: down`, check Atlas: is the cluster up, and is the Elastic IP still on the access list?

## Roll back

A deploy that isn't healthy goes back by itself. To go back by hand, run Deploy with `image_tag` set to an older commit SHA that is still in ECR. The ECR console lists them, newest first. The settings stay as they are.

A deploy with an empty `image_tag` installs the newest code again, so also revert the change in git.

If GitHub is down, do the same on the server, with the region of ECR:

```bash
sudo AWS_REGION=REGION ECR_REPOSITORY=flareflo flareflo-deploy COMMIT_SHA
```

## A workspace's Apollo key leaked

1. The founder deletes the key in Apollo (Settings > Integrations > API) and makes a new one. Only this really stops it.
2. In FlareFlo: Settings > Connected tools > Apollo > Disconnect, then connect the new key.
3. Look at the credits used in Apollo, for use that wasn't theirs.

## Change `ENCRYPTION_KEY`

It protects the Apollo keys and the Gmail and Zoho tokens in the database. Change it when someone who knew it leaves, or when it may have leaked. In that last case also treat the tokens as leaked: ask people to disconnect and connect their tools again.

1. Make the new key: `openssl rand -base64 32`. Save it in the password manager, next to the old one.
2. On the server, open a root shell with `sudo -i`, and stay in it until step 5. Stop both programs. If they kept running, they would save new tokens with the old key while the script changes the others. The site is down until step 5.

```bash
docker stop -t 45 flareflo-web-1 flareflo-worker-1
```

3. Put the new key in Parameter Store. Then write the settings to `/opt/flareflo/.env` yourself, because the script reads the new key from that file, and a deploy would also start the programs. Use the region of Parameter Store:

```bash
aws ssm get-parameters-by-path --path /flareflo/production/ --recursive --with-decryption --region REGION --output json | python3 /opt/flareflo/release/env_from_ssm.py /opt/flareflo/.env
```

4. Run the script in a container of its own, with the image that was running. Check first, then write. `read -rs` keeps the old key out of the shell history:

```bash
IMAGE="$(docker inspect --format '{{.Config.Image}}' flareflo-web-1)"
read -rs OLD_ENCRYPTION_KEY && export OLD_ENCRYPTION_KEY
docker run --rm -it --env-file /opt/flareflo/.env -e OLD_ENCRYPTION_KEY "$IMAGE" node dist/rotate-encryption-key.js
docker run --rm -it --env-file /opt/flareflo/.env -e OLD_ENCRYPTION_KEY "$IMAGE" node dist/rotate-encryption-key.js --write
unset OLD_ENCRYPTION_KEY
```

5. Run Deploy with `image_tag` set to the version from `/opt/flareflo/.last_good_tag`. Don't use `docker start`: the stopped containers still have the old key.

You can run it again if it stopped halfway. If it names integrations that neither key opens, those people must connect that tool again. Keep the old key as long as you keep database backups from before the change.

## Other secrets

- **`AUTH_SECRET`:** change it and [apply it](#apply-a-changed-setting). Sign-ins that are under way fail once. Sessions are in the database, so people stay signed in. To sign everyone out, empty the `sessions` collection.
- **Google or Zoho client secret:** make a second one, change the setting, apply it, then delete the old one.
- **Claude key:** make a new one, change the setting, apply it, then delete the old one.
- **Database password:** change it in Atlas and in the setting right after each other, then apply it. The site is down in between.
- **AWS keys in GitHub:** in IAM, make a second access key for the build or deploy user, change the two GitHub secrets, run Deploy to test, then delete the old key. If one leaked, delete it first.

## Someone asks to delete their data

The owner does it in Settings > Your data > Delete workspace. It deletes the workspace, its decks in S3 and its access to Gmail and Zoho. Database backups keep a copy until they expire. Their card in the founders' club is their own: "Leave the club" on Meet founders removes it.

## Restore the database

Restore a snapshot in Atlas into a **new** cluster and look at it first. Set `SENDING_DISABLED=true` before you point FlareFlo at it: emails that went out after the snapshot are "waiting" again in the restored copy, and would go out twice.
