package recipe

import (
	"os"
	"sync"
	"testing"

	"gopkg.in/yaml.v3"
)

// contractPath is api/openapi.yaml, seen from this package's directory
// (go test runs in it).
const contractPath = "../../../api/openapi.yaml"

// contract is the part of api/openapi.yaml these tests read. The struct
// tags tell yaml.Unmarshal which YAML key goes into which field; every other
// key of the file is skipped.
type contract struct {
	Components struct {
		Schemas map[string]struct {
			Enum []string `yaml:"enum"`
		} `yaml:"schemas"`
	} `yaml:"components"`
}

// loadContract reads and parses the contract once for all tests of the
// package; sync.OnceValues remembers the result and the error.
var loadContract = sync.OnceValues(func() (contract, error) {
	var c contract
	data, err := os.ReadFile(contractPath)
	if err != nil {
		return c, err
	}
	return c, yaml.Unmarshal(data, &c)
})

// ContractEnum returns the values of the enum schema name in
// api/openapi.yaml, in the order of the contract. It is exported only for
// the tests of package recipe_test (schema_test.go): a name in a _test.go
// file is not part of the package outside of tests.
func ContractEnum(t testing.TB, name string) []string {
	t.Helper()
	c, err := loadContract()
	if err != nil {
		t.Fatalf("read contract: %v", err)
	}
	values := c.Components.Schemas[name].Enum
	if len(values) == 0 {
		t.Fatalf("no enum schema %s in the contract", name)
	}
	return values
}
