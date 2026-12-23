// INPUT: the nexus-cua SDK version in go.mod and the released runtime version.
// OUTPUT: the only SDK revision, runtime release and archive digests this host accepts.
// POS: Computer Use supply-chain pin; bump the runtime and its digests together.
package computeruse

// pinnedCUASDKVersion must equal the github.com/nexus-research-lab/nexus-cua/sdk/go
// version in go.mod. TestPinnedCUAVersionMatchesGoModule enforces this.
const pinnedCUASDKVersion = pinnedCUAVersion

// pinnedCUAVersion is the runtime release this host installs and admits.
const pinnedCUAVersion = "0.3.0"

// pinnedCUAArchiveSHA256 binds each installable release asset to a digest
// reviewed in source. The release's own .sha256 file only proves transport
// integrity; this map proves the asset is the one this build was tested with.
// Copy values from the release's SHA256SUMS when bumping pinnedCUAVersion.
var pinnedCUAArchiveSHA256 = map[string]string{
	"nexuscua-0.3.0-macos-arm64.tar.gz":  "6c4220d2a37414326a946de1a4947294c4f202f35fad1aabacbffbcbecd142d3",
	"nexuscua-0.3.0-macos-x86_64.tar.gz": "e9b2d4c45eab4190f3ca27adc7659fcae22ac2f2d68f1aa0889d60df8e182409",
	"nexuscua-0.3.0-windows-x86_64.zip":  "ba459960ef59539aa65ebffd06e20724a8137cc8cb7014e72a273c3492fb0753",
}

func pinnedCUAReleaseAPIURL() string {
	return "https://api.github.com/repos/nexus-research-lab/nexus-cua/releases/tags/v" + pinnedCUAVersion
}
