FROM rockylinux:8
#
# $ docker compose -f test/packages/docker-compose.yml up --build -d centos_8_test
# $ docker exec centos_8_test /packages/centos8_pkg_exec.sh
# $ docker stop centos_8_test
# $ docker rm centos_8_test
#

# Retry helper for the package install in centos8_pkg_exec.sh, which downloads
# repository metadata and dependencies at run time.
COPY --chmod=0755 build/retry.sh /usr/local/bin/retry

WORKDIR /packages

# copy the package tarball and test script
COPY test/packages/centos8_pkg_exec.sh .
COPY helix-auth-svc-centos8.tgz .

# Start the init daemon (systemd) so that systemctl commands will run properly,
# and thus our package installation will be successful.
ENTRYPOINT [ "/sbin/init" ]
