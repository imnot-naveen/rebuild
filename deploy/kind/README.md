# Rebuild on kind

This rehearsal deploys the API preview image and disposable PostGIS to a dedicated cluster. The browser runs separately. The database volume is ephemeral and holds synthetic data only.

Run from the repository root with Docker, kind and a compatible kubectl.

```powershell
New-Item -ItemType Directory -Force dist | Out-Null
$kubeconfig = 'dist/rebuild-rehearsal.kubeconfig'
$cluster = 'rebuild-rehearsal'
$revision = git rev-parse --short HEAD
kind create cluster --name $cluster --kubeconfig $kubeconfig
docker pull postgis/postgis:17-3.7
docker build --target preview --build-arg "REBUILD_VERSION=$revision" -t rebuild-preview:kind-local -f apps/api/Dockerfile .
kind load docker-image --name $cluster postgis/postgis:17-3.7 rebuild-preview:kind-local

function k { kubectl --kubeconfig $kubeconfig @args }
$password = [guid]::NewGuid().ToString('N')
$accessKey = [guid]::NewGuid().ToString('N')
$matchingKey = [guid]::NewGuid().ToString('N')
$database = "postgresql://postgres:${password}@postgres:5432"
$webOrigin = 'http://127.0.0.1:4173'

k create secret generic rebuild-database --from-literal="password=$password"
k create secret generic rebuild-runtime `
  --from-literal="DATABASE_URL=$database/rebuild_operations" `
  --from-literal="ACCESS_DATABASE_URL=$database/rebuild_access" `
  --from-literal="ACCESS_INTERNAL_KEY=$accessKey" `
  --from-literal="MATCHING_INTERNAL_KEY=$matchingKey"
k create configmap rebuild-config `
  --from-literal='AUTH0_ISSUER=https://rebuild-kind.example/' `
  --from-literal='AUTH0_AUDIENCE=https://api.rebuild-kind.example' `
  --from-literal="WEB_ORIGIN=$webOrigin"

k apply -f deploy/kind/postgres.yaml
k rollout status deployment/postgres --timeout=90s
k exec deployment/postgres '--' createdb -U postgres rebuild_operations
k exec deployment/postgres '--' createdb -U postgres rebuild_access
k apply -f deploy/kind/migrate.yaml
k wait --for=condition=complete job/rebuild-migrate --timeout=90s
k apply -f deploy/kind/preview.yaml
k rollout status deployment/rebuild-preview --timeout=90s
```

If kind reports a missing digest during image import, import the local Linux AMD64 variants from a platform-specific archive. For example, after the broken image is built:

```powershell
docker save --platform linux/amd64 -o dist/rebuild-kind-images.tar postgis/postgis:17-3.7 rebuild-preview:kind-local rebuild-preview:kind-unhealthy
python -c 'import subprocess,sys; archive=open(sys.argv[1], "rb"); subprocess.run(["docker","exec","-i",sys.argv[2],"ctr","--namespace=k8s.io","images","import","--platform","linux/amd64","-"],stdin=archive,check=True)' dist/rebuild-kind-images.tar "$cluster-control-plane"
```

The archive command needs Docker image-store support for platform-specific export. Before building the broken image, use the same commands with only the PostGIS and good preview tags.

In another terminal, run `kubectl --kubeconfig dist/rebuild-rehearsal.kubeconfig port-forward service/rebuild-preview 4300:3000`. Then verify the release and try a broken image that listens on a different port.

```powershell
node .github/scripts/check-preview.cjs api http://127.0.0.1:4300 $webOrigin $revision
'FROM rebuild-preview:kind-local', 'ENV PORT=3009' | docker build -t rebuild-preview:kind-unhealthy -
kind load docker-image --name $cluster rebuild-preview:kind-unhealthy
k set image deployment/rebuild-preview preview=rebuild-preview:kind-unhealthy
k rollout status deployment/rebuild-preview --timeout=65s
k get pods -l app=rebuild-preview
k get events --field-selector reason=Unhealthy
k logs -l app=rebuild-preview --tail=20
```

Expect the rollout to fail and the previous ready pod to keep serving. Verify the revision before and after rollback. If the port-forward exits, restart it against the Service.

```powershell
node .github/scripts/check-preview.cjs api http://127.0.0.1:4300 $webOrigin $revision
k rollout undo deployment/rebuild-preview
k rollout status deployment/rebuild-preview --timeout=90s
node .github/scripts/check-preview.cjs api http://127.0.0.1:4300 $webOrigin $revision
```

Stop port-forwarding and delete the disposable cluster with `kind delete cluster --name $cluster`.
