// INPUT: the nexus-cua SDK version in go.mod and the released runtime version.
// OUTPUT: the only SDK revision, runtime release and archive digests this host accepts.
// POS: Computer Use supply-chain pin; bump the runtime and its digests together.
package computeruse

// pinnedCUASDKVersion must equal the github.com/nexus-research-lab/nexus-cua/sdk/go
// version in go.mod. TestPinnedCUAVersionMatchesGoModule enforces this.
const pinnedCUASDKVersion = pinnedCUAVersion

// pinnedCUAVersion is the runtime release this host installs and admits.
const pinnedCUAVersion = "0.3.1"

// pinnedCUAArchiveSHA256 binds each installable release asset to a digest
// reviewed in source. The release's own .sha256 file only proves transport
// integrity; this map proves the asset is the one this build was tested with.
// Copy values from the release's SHA256SUMS when bumping pinnedCUAVersion.
var pinnedCUAArchiveSHA256 = map[string]string{
	"nexuscua-0.3.1-macos-arm64.tar.gz":  "426774d26a42fb13ce01fe4a5834b463984830f041444b3d4adbc3fdae876a55",
	"nexuscua-0.3.1-macos-x86_64.tar.gz": "566ecf89b11a002d9b0923d6ddef81d5978df465ebe484e18702cd270599ef95",
	"nexuscua-0.3.1-windows-x86_64.zip":  "db6a76b72895bcac1beb096f88b3a2044c5cf7947f64dd746ae036f5db3b1aea",
}

func pinnedCUAReleaseAPIURL() string {
	return "https://api.github.com/repos/nexus-research-lab/nexus-cua/releases/tags/v" + pinnedCUAVersion
}
