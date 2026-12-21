# Deploy FlareFlo

FlareFlo runs on one EC2 server: Nginx in front, and two programs under PM2, the web app and the background worker. GitHub builds each release and sends it to the server.

Replace `ELASTIC_IP`, `ACCOUNT_ID`, `BUCKET` and `CONFIG_SET` with your own values. Do the parts in order. The first time takes about two hours, without Google's verification.

## 1. Services around it

### MongoDB Atlas
1. In the Flare project, use the existing cluster or make one (M10 or larger has continuous backups). It must be a replica set. Atlas clusters are.
2. **Database Access:** add a user `flareflo-app` with one privilege: `readWrite` on the database `flareflo`. Nothing else. FlareFlo makes its own collections and indexes.
3. **Network Access:** allow `ELASTIC_IP/32` only. Remove `0.0.0.0/0` if it is there.
4. **Backup:** turn on Cloud Backup, daily, and keep 7 days or more. Restore one into a scratch cluster once, so you know it works.
5. The address is `mongodb+srv://flareflo-app:PASSWORD@CLUSTER/flareflo?retryWrites=true&w=majority`. Escape special characters in the password.

### Google
1. In Google Cloud, make a separate project for production, with an OAuth client of the type "Web application".
2. Authorised redirect URIs, exactly:
   - `https://flareflo.flaretechnologies.in/api/auth/callback/google`
   - `https://flareflo.flaretechnologies.in/api/integrations/gmail/callback`
3. Turn on the Gmail API. Add the scopes `gmail.compose` and `gmail.readonly` to the consent screen.
4. Until Google has verified the app, only people on the test list can connect Gmail, and their access ends after 7 days. Verification of these scopes includes a security assessment and takes weeks. Start early.

### Zoho, S3 and SES
- **Zoho:** in the API console, make a server-based client with the redirect URI `https://flareflo.flaretechnologies.in/api/integrations/zoho/callback`.
- **S3:** a private bucket in `ap-south-1`, with "Block all public access" on.
- **SES:** verify `flaretechnologies.in` in the same region and leave the sandbox.

### DNS
At Hostinger, add an A record: name `flareflo`, value `ELASTIC_IP`.

## 2. The server

1. Start an EC2 instance: Ubuntu 24.04, `t3.small` or larger, 20 GB encrypted gp3 disk, in `ap-south-1`. Give it an Elastic IP. In the metadata options, require IMDSv2.
2. **Security group:** ports 80 and 443 from everywhere. Port 22 must be reachable for GitHub's servers, which have no fixed addresses, so it is open to everyone and protected by keys only. Port 3100 stays closed.
3. **Instance role**, so no AWS keys are on the server:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
      "Resource": "arn:aws:s3:::BUCKET/workspaces/*"
    },
    {
      "Effect": "Allow",
      "Action": "ses:SendEmail",
      "Resource": [
        "arn:aws:ses:ap-south-1:ACCOUNT_ID:identity/flaretechnologies.in",
        "arn:aws:ses:ap-south-1:ACCOUNT_ID:configuration-set/CONFIG_SET"
      ]
    },
    {
      "Effect": "Allow",
      "Action": "ssm:GetParametersByPath",
      "Resource": [
        "arn:aws:ssm:ap-south-1:ACCOUNT_ID:parameter/flareflo/production",
        "arn:aws:ssm:ap-south-1:ACCOUNT_ID:parameter/flareflo/production/*"
      ]
    }
  ]
}
```

4. Sign in over SSH and install what it needs:

```bash
sudo apt-get update && sudo apt-get upgrade -y
sudo apt-get install -y nginx jq unzip curl ca-certificates gnupg certbot python3-certbot-nginx
curl -fsSL https://deb.nodesource.com/gpgkey/nodesource.gpg.key | sudo gpg --dearmor -o /usr/share/keyrings/nodesource.gpg
echo "deb [signed-by=/usr/share/keyrings/nodesource.gpg] https://deb.nodesource.com/node_22.x nodistro main" | sudo tee /etc/apt/sources.list.d/nodesource.list
sudo apt-get update && sudo apt-get install -y nodejs
sudo npm install -g pm2
curl -fsSL https://awscli.amazonaws.com/awscli-exe-linux-x86_64.zip -o /tmp/aws.zip && unzip -q /tmp/aws.zip -d /tmp && sudo /tmp/aws/install
```

5. Allow keys only. In `/etc/ssh/sshd_config.d/10-flareflo.conf` put `PasswordAuthentication no` and `PermitRootLogin no`, then `sudo systemctl reload ssh`. Keep your session open until a second sign-in works.
6. Make the user that runs FlareFlo. It has no password and no `sudo`:

```bash
sudo useradd --create-home --shell /bin/bash flareflo
sudo install -d -o flareflo -g flareflo -m 750 /srv/flareflo /srv/flareflo/production /srv/flareflo/production/releases
sudo install -d -o root -g flareflo -m 750 /etc/flareflo
```

7. Copy the three scripts from `deploy/` to your home folder on the server, then:

```bash
sudo install -o root -g root -m 755 flareflo-deploy.sh /usr/local/bin/flareflo-deploy
sudo install -o root -g root -m 755 flareflo-restart.sh /usr/local/bin/flareflo-restart
sudo install -o root -g root -m 755 flareflo-env.sh /usr/local/sbin/flareflo-env
```

8. Start PM2 when the server starts, and keep its logs small:

```bash
sudo env PATH=$PATH:/usr/bin pm2 startup systemd -u flareflo --hp /home/flareflo
sudo -iu flareflo pm2 install pm2-logrotate
sudo -iu flareflo pm2 set pm2-logrotate:max_size 20M
sudo -iu flareflo pm2 set pm2-logrotate:retain 14
```

## 3. Settings and secrets

`.env.example` lists every setting and what it is for. In production:

- `APP_URL=https://flareflo.flaretechnologies.in`, with no slash at the end.
- Make `AUTH_SECRET` and `ENCRYPTION_KEY` with `openssl rand -base64 32`, one each. Don't reuse the ones from your computer. Keep a copy of `ENCRYPTION_KEY` in the company password manager: without it, a database backup can't be used to restore the Gmail, Zoho and Apollo connections.
- Leave out every `*_BASE_URL`. Those are for tests.

**Recommended: SSM Parameter Store.** You see who changed what, and nobody has to edit files on the server.

1. In the AWS console, under Systems Manager > Parameter Store, make one parameter per setting, such as `/flareflo/production/ENCRYPTION_KEY`. Use the type `SecureString` for all of them. Use the console, because a value typed in a shell stays in its history.
2. On the server: `sudo flareflo-env production`. It writes `/etc/flareflo/production.env`, which only root and the app can read.

**Or: a file by hand.** `sudoedit /etc/flareflo/production.env`, one `NAME='value'` per line. Then `sudo chown root:flareflo /etc/flareflo/production.env && sudo chmod 640 /etc/flareflo/production.env`.

Either way, run `sudo -iu flareflo flareflo-restart production` after a change. The apps read their settings only when they start.

## 4. Nginx and the certificate

1. Copy `deploy/nginx.conf` to `/etc/nginx/sites-available/flareflo`.
2. Then:

```bash
sudo ln -s /etc/nginx/sites-available/flareflo /etc/nginx/sites-enabled/flareflo
sudo rm /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx --redirect -d flareflo.flaretechnologies.in
sudo certbot renew --dry-run
```

## 5. GitHub

1. On your computer, make a key only for deploys: `ssh-keygen -t ed25519 -N "" -C flareflo-deploy -f flareflo-deploy`.
2. On the server, put the public half in `/home/flareflo/.ssh/authorized_keys` on one line, after the limits. With these, the key can install a release and nothing else:

```text
restrict,command="/usr/local/bin/flareflo-deploy" ssh-ed25519 AAAA... flareflo-deploy
```

```bash
sudo chown -R flareflo:flareflo /home/flareflo/.ssh && sudo chmod 700 /home/flareflo/.ssh && sudo chmod 600 /home/flareflo/.ssh/authorized_keys
```

3. In the repository settings, make an environment `production`. Limit it to the branch `main`, and add required reviewers if someone should approve each deploy. Add these secrets to it:
   - `DEPLOY_HOST`: the Elastic IP
   - `DEPLOY_SSH_KEY`: the private half of the key. Delete it from your computer afterwards.
   - `DEPLOY_KNOWN_HOSTS`: the output of `ssh-keyscan -t ed25519 ELASTIC_IP`. Compare it with `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` on the server.
4. Protect `main`: require a pull request and the CI checks `check` and `browser`.
5. Deploys are off until you set the repository **variable** `DEPLOY_PRODUCTION` to `on`.

## 6. The first release

1. Merge `develop` into `main`, or run the last "Deploy" workflow again.
2. The workflow builds, installs, and checks the site. If the new release isn't healthy, the server goes back to the one before and the workflow fails.
3. Check by hand:
   - `https://flareflo.flaretechnologies.in/api/health` answers `{"ok":true,"db":"ok","worker":"ok"}`.
   - Sign in with Google, connect Gmail, save a message to yourself to drafts.
   - `/admin` opens for the people in `FLARE_ADMIN_EMAILS`.
4. In UptimeRobot, add an HTTP monitor on `/api/health`, every 5 minutes. It answers 503 when the database or the worker is down.

## A test copy (optional)

`develop` can go to the same server, next to production:

1. Do step 2.6 again for `/srv/flareflo/dev` and `/srv/flareflo/dev/releases`.
2. Use other values for everything in `/flareflo/dev/`: its own database and user, its own keys, its own Google client. Set `SENDING_DISABLED=true` unless you test with your own addresses. Add `/flareflo/dev` to the SSM part of the instance role.
3. Copy the Nginx file, with another name and port 3101, and add DNS and a certificate.
4. Make a GitHub environment `dev` with the same three secrets, and set the variables `DEPLOY_DEV` to `on` and `DEPLOY_DEV_URL` to its address.

## Good to know

- The site is away for a second or two during a restart. Emails that wait stay in the database.
- Each release is in `/srv/flareflo/production/releases`. The five newest are kept. To go back by hand, see [runbook.md](runbook.md).
