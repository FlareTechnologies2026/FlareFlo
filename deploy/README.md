# Deploy FlareFlo

FlareFlo runs on one EC2 server that is used for nothing else, the same way as Flare CRM: Docker, Caddy, Amazon ECR and AWS Systems Manager (SSM). No SSH port is open.

| Container           | What it does                                                              |
| ------------------- | ------------------------------------------------------------------------- |
| `flareflo-caddy-1`  | Gets and renews the HTTPS certificate, and passes requests to the web app |
| `flareflo-web-1`    | The site (Next.js, port 3100). Only Caddy can reach it                    |
| `flareflo-worker-1` | Background jobs, and all email                                            |

`web` and `worker` use one image. GitHub Actions builds it, tags it with the commit SHA and pushes it to ECR. The settings are in SSM Parameter Store.

For daily work and problems, see the [runbook](../docs/runbook.md). In this file, replace `ACCOUNT_ID`, `INSTANCE_ID`, `REGION`, `ELASTIC_IP`, `BUCKET` and `CONFIG_SET` with your own values. Don't write the real ones in this repository: it is public.

## How a deploy works

**Merging never deploys.** In GitHub, go to Actions > Deploy > Run workflow, choose `main`, and leave `image_tag` empty.

1. GitHub runs lint, the type check and the unit tests, builds the image and pushes it to ECR.
2. GitHub asks SSM to run `/usr/local/bin/flareflo-deploy` on the server. That pulls the image and takes the `deploy/` folder out of it, so the server always uses the deploy files of the version it installs.
3. `deploy.sh` writes the settings from Parameter Store to `/opt/flareflo/.env`, which only root can read. If a required one is missing, it stops there and the running version stays as it is.
4. It starts the new version. The site is away for a few seconds.
5. The site must be healthy within 150 seconds. The health check covers the site, the database and the worker. Then it waits 130 seconds and checks again, and neither program may have restarted.
6. Only then does the version count as good, and its tag goes in `/opt/flareflo/.last_good_tag`.

**If a check fails,** the server starts the last good version again, and the workflow fails. The logs of the failed version are in `/opt/flareflo/last-failure.log` on the server, not on GitHub, because the deploy logs are public.

**Settings are not rolled back.** The older version starts with the settings that are in Parameter Store now. And when you deploy the version that is already running to apply a setting, there is no other version to go back to. If a wrong setting took the site down, correct it and deploy again.

**To go back to an older version by hand,** run Deploy with `image_tag` set to its commit SHA. It must still be in ECR. This skips the tests and the build, and takes about 3 minutes.

## One-time setup

Do these in order.

### 1. Services around it

**MongoDB Atlas**

1. Use the existing cluster in the Flare project or make one. It must be a replica set. Atlas clusters are.
2. **Database Access:** add a user `flareflo-app` with one privilege: `readWrite` on the database `flareflo`. FlareFlo makes its own collections and indexes.
3. **Network Access:** allow `ELASTIC_IP/32` only. Remove `0.0.0.0/0` if it is there.
4. **Backup:** turn on Cloud Backup, daily, and keep 7 days or more. Restore one into a scratch cluster once, so you know it works.
5. The address is `mongodb+srv://flareflo-app:PASSWORD@CLUSTER/flareflo?retryWrites=true&w=majority`. Escape special characters in the password.

**Google**

1. Make a separate Google Cloud project for production, with an OAuth client of the type "Web application".
2. Authorised redirect URIs, exactly:
   - `https://flareflo.flaretechnologies.in/api/auth/callback/google`
   - `https://flareflo.flaretechnologies.in/api/integrations/gmail/callback`
3. Turn on the Gmail API. Add the scopes `gmail.compose` and `gmail.readonly` to the consent screen.
4. Until Google has verified the app, only people on the test list can connect Gmail, and their access ends after 7 days. Verification includes a security assessment and takes weeks. Start early.

**Zoho, S3 and SES**

- **Zoho:** in the API console, make a server-based client with the redirect URI `https://flareflo.flaretechnologies.in/api/integrations/zoho/callback`.
- **S3:** a private bucket, with "Block all public access" on.
- **SES:** `flaretechnologies.in` is approved in Sydney (`ap-southeast-2`). If the server and S3 are in another region, set `SES_REGION`.

**DNS**

At Hostinger, add an A record: name `flareflo`, value `ELASTIC_IP`. Don't add an AAAA record: Docker would then hide the visitors' own addresses from Caddy, and all of them would share one sign-in limit.

### 2. ECR

Make a private repository `flareflo` in `REGION`. Leave the tags mutable, or running Deploy twice on the same commit fails at the push. Add a lifecycle rule that keeps the newest 20 images: those are the versions you can go back to.

### 3. The server

1. Start an EC2 instance in `REGION`: Ubuntu 24.04, **x86** (the image is built for `linux/amd64`), `t3.small` or larger, 30 GB encrypted gp3 disk. Give it an Elastic IP.
2. **Security group:** ports 80 and 443 from everywhere. Nothing else, and no port 22.
3. **Metadata options:** require IMDSv2 and set the **hop limit to 2**. `web` and `worker` get their access to S3 and SES from the server's IAM role, and from inside a container that is one hop further. With a limit of 1, pitch decks and founders' club notices fail.

   ```bash
   aws ec2 modify-instance-metadata-options --region REGION --instance-id INSTANCE_ID --http-endpoint enabled --http-tokens required --http-put-response-hop-limit 2
   ```

4. **IAM role** for the server: the AWS managed policy `AmazonSSMManagedInstanceCore`, plus the policy below. The managed policy can read every parameter in the account by name, so the last statement takes that away. FlareFlo only reads its own, by path.

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Effect": "Allow",
         "Action": "ecr:GetAuthorizationToken",
         "Resource": "*"
       },
       {
         "Effect": "Allow",
         "Action": [
           "ecr:BatchCheckLayerAvailability",
           "ecr:BatchGetImage",
           "ecr:GetDownloadUrlForLayer"
         ],
         "Resource": "arn:aws:ecr:REGION:ACCOUNT_ID:repository/flareflo"
       },
       {
         "Effect": "Allow",
         "Action": "ssm:GetParametersByPath",
         "Resource": [
           "arn:aws:ssm:REGION:ACCOUNT_ID:parameter/flareflo/production",
           "arn:aws:ssm:REGION:ACCOUNT_ID:parameter/flareflo/production/*"
         ]
       },
       {
         "Effect": "Allow",
         "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
         "Resource": "arn:aws:s3:::BUCKET/workspaces/*"
       },
       {
         "Effect": "Allow",
         "Action": "ses:SendEmail",
         "Resource": [
           "arn:aws:ses:ap-southeast-2:ACCOUNT_ID:identity/flaretechnologies.in",
           "arn:aws:ses:ap-southeast-2:ACCOUNT_ID:configuration-set/CONFIG_SET"
         ]
       },
       {
         "Effect": "Deny",
         "Action": ["ssm:GetParameter", "ssm:GetParameters"],
         "Resource": "*"
       }
     ]
   }
   ```

   Leave out the `configuration-set` line if you don't set `SES_CONFIGURATION_SET`. If the secrets use your own KMS key instead of `aws/ssm`, also allow `kms:Decrypt` on that key.

5. Open a shell: EC2 > the instance > Connect > Session Manager. Then install Docker and the AWS CLI:

   ```bash
   sudo -i
   apt-get update && apt-get upgrade -y
   apt-get install -y ca-certificates curl jq python3 unzip
   install -m 0755 -d /etc/apt/keyrings
   curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
   echo "deb [arch=amd64 signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" > /etc/apt/sources.list.d/docker.list
   apt-get update && apt-get install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin
   curl -fsSL https://awscli.amazonaws.com/awscli-exe-linux-x86_64.zip -o /tmp/aws.zip && unzip -q /tmp/aws.zip -d /tmp && /tmp/aws/install
   docker compose version # must be 2.30 or newer
   ```

6. Install the one file that is put on the server by hand. In the same shell:

   ```bash
   curl -fsSL https://raw.githubusercontent.com/FlareTechnologies2026/FlareFlo/main/deploy/bootstrap.sh -o /usr/local/bin/flareflo-deploy
   chmod 755 /usr/local/bin/flareflo-deploy
   ```

   Do this again when `deploy/bootstrap.sh` changes. Everything else arrives with each deploy.

### 4. GitHub

Make two IAM users without console access, each with one access key.

**Build user**, which can only push to the one ECR repository:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": "ecr:GetAuthorizationToken",
      "Resource": "*"
    },
    {
      "Effect": "Allow",
      "Action": [
        "ecr:BatchCheckLayerAvailability",
        "ecr:BatchGetImage",
        "ecr:CompleteLayerUpload",
        "ecr:GetDownloadUrlForLayer",
        "ecr:InitiateLayerUpload",
        "ecr:PutImage",
        "ecr:UploadLayerPart"
      ],
      "Resource": "arn:aws:ecr:REGION:ACCOUNT_ID:repository/flareflo"
    }
  ]
}
```

**Deploy user**, which can only run commands on the one server. They run as root, so guard this key well:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": "ssm:SendCommand",
      "Resource": [
        "arn:aws:ec2:REGION:ACCOUNT_ID:instance/INSTANCE_ID",
        "arn:aws:ssm:REGION::document/AWS-RunShellScript"
      ]
    },
    {
      "Effect": "Allow",
      "Action": "ssm:GetCommandInvocation",
      "Resource": "*"
    }
  ]
}
```

Then, in the repository settings:

| Where                                            | Name                                                       | Value                       |
| ------------------------------------------------ | ---------------------------------------------------------- | --------------------------- |
| Repository variables                             | `AWS_REGION`                                               | `REGION`, of ECR and server |
|                                                  | `ECR_REPOSITORY`                                           | `flareflo`                  |
|                                                  | `EC2_INSTANCE_ID`                                          | `INSTANCE_ID`               |
| Repository secrets                               | `AWS_BUILD_ACCESS_KEY_ID`, `AWS_BUILD_SECRET_ACCESS_KEY`   | Build user                  |
| Environment `aws-production`, branch `main` only | `AWS_DEPLOY_ACCESS_KEY_ID`, `AWS_DEPLOY_SECRET_ACCESS_KEY` | Deploy user, as secrets     |

Add required reviewers to the environment if someone should approve each deploy. Protect `main`: require a pull request and the checks `check`, `docker` and `browser`.

### 5. Settings

In the AWS console, go to Systems Manager > Parameter Store, in `REGION`. Make one parameter per setting, such as `/flareflo/production/MONGODB_URI`. Use the console, because a value typed in a shell stays in its history. `.env.example` says more about each one.

| Name                                   | Type         | Needed               | Notes                                                                             |
| -------------------------------------- | ------------ | -------------------- | --------------------------------------------------------------------------------- |
| `MONGODB_URI`                          | SecureString | yes                  | With the database name `flareflo` before the `?`                                  |
| `AUTH_SECRET`                          | SecureString | yes                  | `openssl rand -base64 32`                                                         |
| `ENCRYPTION_KEY`                       | SecureString | yes                  | `openssl rand -base64 32`, a different value. Keep a copy in the password manager |
| `AUTH_GOOGLE_ID`                       | String       | yes                  | Production OAuth client                                                           |
| `AUTH_GOOGLE_SECRET`                   | SecureString | yes                  |                                                                                   |
| `APP_URL`                              | String       | yes                  | `https://flareflo.flaretechnologies.in`                                           |
| `SITE_DOMAIN`                          | String       | yes                  | `flareflo.flaretechnologies.in`. Read by Caddy, not by the app                    |
| `SENDING_DISABLED`                     | String       | for the first deploy | `true` until the live checks pass                                                 |
| `FLARE_ADMIN_EMAILS`                   | String       | no                   | Who can open `/admin`                                                             |
| `ANTHROPIC_API_KEY`                    | SecureString | no                   | Without it the AI buttons don't work                                              |
| `AWS_REGION`, `S3_BUCKET`              | String       | no                   | Pitch decks                                                                       |
| `SES_FROM`, `SES_REGION`               | String       | no                   | Founders' club notices. Without `SES_REGION`, SES uses `AWS_REGION`               |
| `SES_CONFIGURATION_SET`                | String       | no                   | Don't use the CRM's set: its bounce events go to the CRM                          |
| `ZOHO_CLIENT_ID`, `ZOHO_CLIENT_SECRET` | SecureString | no                   |                                                                                   |
| `SENTRY_DSN`, `LOG_LEVEL`              | String       | no                   |                                                                                   |

- Don't create `PORT` or `NODE_ENV`: the deploy refuses them.
- Never set a `*_BASE_URL`: those are for tests.
- Don't lose `ENCRYPTION_KEY`. Without it, a database backup can't bring back the Gmail, Zoho and Apollo connections.
- A change only counts after a deploy. See "Apply a changed setting" in the [runbook](../docs/runbook.md).

### 6. The first deploy

1. Check that `SENDING_DISABLED` is `true`, and run Deploy.
2. `https://flareflo.flaretechnologies.in/api/health` answers `{"ok":true,"db":"ok","worker":"ok"}`.
3. Sign in with Google and connect Gmail. `/admin` opens for the people in `FLARE_ADMIN_EMAILS`.
4. Set `SENDING_DISABLED` to `false`, apply it, and save a message to yourself to drafts.
5. In UptimeRobot, add an HTTP monitor on `/api/health`, every 5 minutes. It answers 503 when the database or the worker is down.
