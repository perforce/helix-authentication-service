FROM ubuntu:22.04
#
# $ docker compose -f test/packages/docker-compose.yml up --build -d ubuntu_22_test
# $ docker exec ubuntu_22_test /packages/ubuntu22_pkg_exec.sh
# $ docker stop ubuntu_22_test
# $ docker rm ubuntu_22_test
#

# Package post-install expects a USER environment variable.
ENV USER=root

# The docker base images are generally minimal, and our package and its
# post-install script have certain requirements, so install those now.
COPY --chmod=0755 build/retry.sh /usr/local/bin/retry
RUN retry sh -c 'apt-get -q update && \
    apt-get -q -y install sudo systemd systemd-sysv'

WORKDIR /packages

# copy the package tarball and test script
COPY test/packages/ubuntu22_pkg_exec.sh .
COPY helix-auth-svc-ubuntu22.tgz .

# Start the init daemon (systemd) so that systemctl commands will run properly,
# and thus our package installation will be successful.
ENTRYPOINT [ "/sbin/init" ]
