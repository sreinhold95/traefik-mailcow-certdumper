# Traefik Certdumper (mailcow / grommunio)

Dumps certificates from [Traefik](https://traefik.io/traefik/) (`acme.json`, Traefik v2 and v3) into PEM files,
so mail servers that terminate TLS themselves (SMTP, IMAP, POP3) can use the Let's Encrypt certificate Traefik obtained.

Originally written for [Mailcow Dockerized](https://github.com/mailcow/mailcow-dockerized); it now also works for
[grommunio](https://grommunio.com) (see `grommunio/` in `sreinhold95/private_stacks`) and any other service that reads PEM files.

Image: `ghcr.io/sreinhold95/traefik-mailcow-certdumper:latest` (built by GitHub Actions on every push to `master`).

## Environment Variables

| Variable       | Default       | Description |
| -------------- | ------------- | ----------- |
| ACME_JSON_PATH | ./acme.json   | The path to the `acme.json` created by Traefik |
| DOMAIN         | example.com   | The domain to get the certificate for (main domain or one of the SANs) |
| CERT_RESOLVER  | *(any)*       | Only use certificates of this Traefik certificate resolver |
| CERT_PATH      | ./cert.pem    | The path to write the certificate (full chain) to |
| KEY_PATH       | ./key.pem     | The path to write the private key to |
| CERT_MODE      | 644           | File mode of the certificate (octal) |
| KEY_MODE       | 600           | File mode of the private key (octal) |
| RUN_AT_START   | true          | Dump the certificates at the start of the container |
| POLL_INTERVAL  | 5000          | How often `acme.json` is checked for changes (ms) |
| RELOAD_MODE    | mailcow       | After a changed certificate: `mailcow` reloads postfix/nginx/dovecot of mailcow (needs the docker socket), `command` runs `RELOAD_COMMAND`, `none` only writes the files |
| RELOAD_COMMAND |               | Shell command for `RELOAD_MODE=command` (the docker CLI is installed) |

Files are only rewritten when their content changed, and they are replaced atomically (temp file + rename),
so watchers never see a half written certificate.

## Example: mailcow

``` yml
services:
  certdumper:
    image: 'ghcr.io/sreinhold95/traefik-mailcow-certdumper:latest'
    volumes:
      - "/var/run/docker.sock:/var/run/docker.sock" # Used to restart the mailcow services after dumping
      - "/path/to/acme.json:/acme.json:ro" # The path to the acme.json
      - "/path/to/mailcow-dockerized/data/assets/ssl:/ssl" # The path to the Mailcow ssl directory
    environment:
      ACME_JSON_PATH: "/acme.json"
      DOMAIN: "example.com"
      CERT_PATH: "/ssl/cert.pem"
      KEY_PATH: "/ssl/key.pem"
```

## Example: grommunio (gromox-container)

The grommunio containers watch their certificate files themselves (`SSL_INSTALL_TYPE=3` + `CERT_WATCH=true`)
and reload nginx/postfix and restart gromox-imap/pop3/http on a change, so no docker socket is needed:

``` yml
services:
  certdumper:
    image: 'ghcr.io/sreinhold95/traefik-mailcow-certdumper:latest'
    volumes:
      - "/opt/traefik/acme.json:/acme.json:ro"
      - "grommunio_certs:/certs"
    environment:
      ACME_JSON_PATH: "/acme.json"
      DOMAIN: "mail.example.com"
      CERT_PATH: "/certs/fullchain.pem"
      KEY_PATH: "/certs/privkey.pem"
      RELOAD_MODE: "none"
```
