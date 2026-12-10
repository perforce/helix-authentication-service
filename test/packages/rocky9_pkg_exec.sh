#!/bin/bash
#
# Test package installation on RockyLinux 9.
#
# Note that this test relies on systemd which requires a privileged container.
#
set -e

# ensure we can run systemd properly in this container
WAIT_COUNT=0
while ! systemctl list-units >/dev/null 2>&1; do
    WAIT_COUNT=$(($WAIT_COUNT + 1))
    if [[ $WAIT_COUNT -gt 10 ]]; then
        echo 'error: unable to run systemd!'
        exit 1
    fi
    sleep 1
done

# Turn off dnf cache maintenance that fires at exactly the wrong time and causes
# our tests to fail (c.f. https://bugzilla.redhat.com/show_bug.cgi?id=1814337).
#
# Disable and stop the timer and wait some arbitrary amount of time in the hopes
# that the dnf cache cleanup will not get in our way.
echo -e '\nDisabling the DNF cache timer...\n'
systemctl disable dnf-makecache.timer
systemctl stop dnf-makecache.timer
sleep 60

echo -e '\nInstalling helix-auth-svc package...\n'
# Install with all repositories disabled: the package needs only what the test
# image already has (shadow-utils, systemd), and reaching the Rocky mirrors from
# the build agents is unreliable, so a metadata download must not fail the test.
tar zxf helix-auth-svc-centos9.tgz
yum -y --disablerepo='*' install ./yum/rhel/9/x86_64/helix-auth-svc-*.rpm

# ensure the package is fully installed
rpm -qa helix-auth-svc | grep -q helix-auth-svc || { echo 'package install failed' ; exit 1; }

# ensure 'p4auth' user and group are created and own the installation
getent group p4auth
getent passwd p4auth
grep -q '^SVC_USER=p4auth$' /opt/perforce/helix-auth-svc/.env || { echo '.env missing SVC_USER=p4auth' ; exit 1; }
grep -q '^SVC_GROUP=p4auth$' /opt/perforce/helix-auth-svc/.env || { echo '.env missing SVC_GROUP=p4auth' ; exit 1; }
test "$(stat -c '%U:%G' /opt/perforce/helix-auth-svc/.env)" = 'p4auth:p4auth' || { echo '.env not owned by p4auth' ; exit 1; }
test "$(stat -c '%a' /opt/perforce/helix-auth-svc/.env)" = '600' || { echo '.env is not mode 600' ; exit 1; }

# ensure the private keys in certs/ are readable only by the service account (HAS-750)
for KEYFILE in /opt/perforce/helix-auth-svc/certs/*.key /opt/perforce/helix-auth-svc/certs/*.p12; do
    test "$(stat -c '%U:%a' "$KEYFILE")" = 'p4auth:600' || { echo "$KEYFILE is not mode 600 owned by p4auth" ; exit 1; }
done

# ensure the installation has its own certificate, signed by the bundled CA,
# rather than the sample whose private key is public (HAS-754)
grep -qx "CERT_FILE='certs/local.crt'" /opt/perforce/helix-auth-svc/.env || { echo '.env CERT_FILE is not certs/local.crt' ; exit 1; }
grep -qx "KEY_FILE='certs/local.key'" /opt/perforce/helix-auth-svc/.env || { echo '.env KEY_FILE is not certs/local.key' ; exit 1; }
/opt/perforce/helix-auth-svc/bin/node -e "
const crypto = require('node:crypto')
const fs = require('node:fs')
const load = (name) => new crypto.X509Certificate(fs.readFileSync('/opt/perforce/helix-auth-svc/certs/' + name))
const local = load('local.crt')
if (local.publicKey.equals(load('server.crt').publicKey)) { throw new Error('local.crt uses the sample key') }
if (!local.checkIssued(load('ca.crt'))) { throw new Error('local.crt is not issued by ca.crt') }
if (!local.checkPrivateKey(crypto.createPrivateKey(fs.readFileSync('/opt/perforce/helix-auth-svc/certs/local.key')))) { throw new Error('local.key does not match local.crt') }
" || { echo 'certs/local.crt is not a valid per-install certificate' ; exit 1; }

# ensure the package.json has the expected version string
grep -qE 'P4AS/noarch/20..\..+?/.+' /opt/perforce/helix-auth-svc/package.json || { echo 'package.json missing version' ; exit 1; }

# ensure certain files are present
echo -e '\nTesting for presence of certain files...\n'
test -f /opt/perforce/helix-auth-svc/.env
test -f /opt/perforce/helix-auth-svc/README.html
test -x /opt/perforce/helix-auth-svc/bin/configure-auth-service.sh
test -x /opt/perforce/helix-auth-svc/bin/node
/opt/perforce/helix-auth-svc/bin/node --version | grep -Eq '^v24\.' || { echo 'Node version wrong!'; exit 1; }
test -f /opt/perforce/helix-auth-svc/private/admin/assets/index-*.js

# ensure the systemd service is running
systemctl status helix-auth | grep 'Active: active' || { echo 'service not active' ; exit 1; }

# finally remove the package to make sure that does not fail horribly
echo -e '\nRemoving helix-auth-svc package...\n'
yum -y --disablerepo='*' erase helix-auth-svc
test ! -f /etc/systemd/system/helix-auth.service
cat <<EOT

==============================================================================
PACKAGE TESTS PASSED
==============================================================================

EOT
