#!/bin/bash
#
# Test package installation on Ubuntu 26.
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

echo -e '\nInstalling helix-auth-svc package...\n'
tar zxf helix-auth-svc-ubuntu26.tgz
retry apt-get -q -y install ./apt/ubuntu/resolute/incoming/helix-auth-svc_*.deb

# ensure the package is fully installed
dpkg-query -s helix-auth-svc | grep -q 'install ok installed' || { echo 'package install failed' ; exit 1; }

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
apt-get -q -y remove helix-auth-svc
test ! -f /etc/systemd/system/helix-auth.service
cat <<EOT

==============================================================================
PACKAGE TESTS PASSED
==============================================================================

EOT
