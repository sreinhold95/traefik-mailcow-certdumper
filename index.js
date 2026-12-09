// @ts-check

const fs = require('fs')
const path = require('path')
const { createLogger, format, transports } = require('winston')
const { spawnSync } = require('child_process')

const logger = createLogger()

const acmeJsonPath = process.env.ACME_JSON_PATH || './acme.json'
const domain = process.env.DOMAIN || 'example.com'
const certificatePath = process.env.CERT_PATH || './cert.pem'
const keyPath = process.env.KEY_PATH || './key.pem'
const runAtStart = (process.env.RUN_AT_START || 'true') === 'true'
// Optional: only take certificates of this Traefik certificate resolver
const certResolver = process.env.CERT_RESOLVER || ''
// What to do after new certificates were written:
//   mailcow   reload postfix/nginx/dovecot of mailcow-dockerized (default, original behaviour)
//   command   run RELOAD_COMMAND in a shell (docker CLI and socket available if mounted)
//   none      only write the files (e.g. grommunio containers with CERT_WATCH=true pick them up)
const reloadMode = (process.env.RELOAD_MODE || 'mailcow').toLowerCase()
const reloadCommand = process.env.RELOAD_COMMAND || ''
const pollInterval = parseInt(process.env.POLL_INTERVAL || '5000', 10)
const certMode = parseInt(process.env.CERT_MODE || '644', 8)
const keyMode = parseInt(process.env.KEY_MODE || '600', 8)

if (process.env.NODE_ENV !== 'production') {
    logger.add(new transports.Console({ format: format.simple(), level: 'debug' }))
} else {
    logger.add(new transports.Console({ format: format.combine(format.timestamp(), format.json()), level: 'info' }))
}

logger.info('CertDumper started')
logger.info(`Domain: '${domain}'`)
logger.info(`ACME JSON path: '${acmeJsonPath}'`)
logger.info(`Certificate resolver: '${certResolver || '<any>'}'`)
logger.info(`Certificate path: '${certificatePath}'`)
logger.info(`Key path: '${keyPath}'`)
logger.info(`Reload mode: '${reloadMode}'`)

fs.watchFile(acmeJsonPath, { interval: pollInterval }, (curr, prev) => {
    if (curr.mtimeMs === prev.mtimeMs && curr.size === prev.size) {
        return
    }
    logger.info(`File ${acmeJsonPath} changed`)
    dumpCerts()
})

if (runAtStart) {
    dumpCerts()
}

/**
 * Finds the certificate for the configured domain. The domain may be the main
 * domain of the certificate or one of its SANs. Works with the acme.json
 * layout of Traefik v2 and v3 ({ "<resolver>": { "Certificates": [...] } }).
 */
function findCertificate(acmeJson) {
    const resolvers = Object.entries(acmeJson)
        .filter(([name]) => !certResolver || name === certResolver)
        .map(([, value]) => value)
    const certs = resolvers.flatMap(resolver => (resolver && Array.isArray(resolver.Certificates)) ? resolver.Certificates : [])
    const byMain = certs.find(c => c && c.domain && c.domain.main === domain)
    if (byMain) {
        return byMain
    }
    return certs.find(c => c && c.domain && Array.isArray(c.domain.sans) && c.domain.sans.includes(domain))
}

/**
 * Writes the file only when the content changed. Writes to a temporary file
 * first and renames it, so readers never see a half written certificate.
 * @returns {boolean} true when the file was (re)written
 */
function writeIfChanged(file, data, mode) {
    try {
        if (fs.readFileSync(file).equals(data)) {
            return false
        }
    } catch (err) {
        // file does not exist yet
    }
    const tmp = path.join(path.dirname(file), `.${path.basename(file)}.tmp`)
    fs.writeFileSync(tmp, data, { mode })
    fs.chmodSync(tmp, mode)
    fs.renameSync(tmp, file)
    return true
}

function dumpCerts() {
    try {
        const acmeJson = JSON.parse(fs.readFileSync(acmeJsonPath, 'utf8'))
        const cert = findCertificate(acmeJson)

        if (!cert) {
            logger.info(`No certificate for '${domain}' found`)
            return
        }

        // Write the key first: a watcher that sees the new certificate must
        // find the matching key already in place.
        const keyChanged = writeIfChanged(keyPath, Buffer.from(cert.key, 'base64'), keyMode)
        const certChanged = writeIfChanged(certificatePath, Buffer.from(cert.certificate, 'base64'), certMode)

        if (!keyChanged && !certChanged) {
            logger.info('Certificates unchanged')
            return
        }

        logger.info('Successfully dumped certificates')

        reload()
    } catch (err) {
        logger.error(`Error dumping certificates: ${err}`)
    }
}

function reload() {
    switch (reloadMode) {
        case 'none':
            return
        case 'command':
            runCommand(reloadCommand)
            return
        case 'mailcow':
        default:
            restartMailcow()
    }
}

function runCommand(command) {
    if (!command) {
        logger.error('RELOAD_MODE=command but RELOAD_COMMAND is empty')
        return
    }
    logger.info(`Running reload command: ${command}`)
    const result = spawnSync(command, { shell: '/bin/sh' })
    if (result.status !== 0) {
        printOutput(result.output)
        logger.error(`Reload command failed with exit code ${result.status}: ${result.error}`)
    }
}

function restartMailcow() {
    reloadMailcowService('postfix', 'postfix-mailcow', 'postfix reload')
    reloadMailcowService('nginx', 'nginx-mailcow', 'nginx -s reload')
    reloadMailcowService('dovecot', 'dovecot-mailcow', 'dovecot reload')
}

function reloadMailcowService(name, containerName, command) {
    logger.info(`Reloading ${name}`)
    const result = spawnSync(`
container=$(docker ps -qaf name=${containerName})
if [ $container ]
then
docker exec $container ${command}
else
exit 126
fi
    `,
        { shell: '/bin/sh' })
    if (result.status == 126) {
        logger.info(`${name} not running`)
    } else if (result.status !== 0) {
        printOutput(result.output)
        logger.error(`Reloading ${name} failed with exit code ${result.status}: ${result.error}`)
    }
}

function printOutput(output) {
    if (!output) {
        return
    }

    for (let line of output) {
        if (line && line.toString() !== "") {
            logger.error(line.toString())
        }
    }
}
