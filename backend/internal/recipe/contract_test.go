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
		Schemas map[string]contractSchema `yaml:"schemas"`
	} `yaml:"components"`
}

// contractSchema is one schema or one property of a schema. Minimum and
// Maximum are pointers to tell "not given" from 0.
type contractSchema struct {
	Enum       []string                  `yaml:"enum"`
	Minimum    *float64                  `yaml:"minimum"`
	Maximum    *float64                  `yaml:"maximum"`
	Properties map[string]contractSchema `yaml:"properties"`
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

// ContractRange returns the minimum and maximum of a property of the schema
// name, or of the schema itself if property is empty. Exported for the same
// reason as ContractEnum.
func ContractRange(t testing.TB, name, property string) (lowest, highest float64) {
	t.Helper()
	c, err := loadContract()
	if err != nil {
		t.Fatalf("read contract: %v", err)
	}
	schema := c.Components.Schemas[name]
	if property != "" {
		schema = schema.Properties[property]
	}
	if schema.Minimum == nil || schema.Maximum == nil {
		t.Fatalf("no minimum and maximum for %s.%s in the contract", name, property)
	}
	return *schema.Minimum, *schema.Maximum
}
