param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('Start', 'Recur', 'Verify', 'Golden', 'Stop')]
    [string]$Action,
    [switch]$AutoClose,
    [ValidateSet(1, 2)]
    [int]$ToolRounds = 2
)

$ErrorActionPreference = 'Stop'
$envFileSetting = $env:COMPOSE_DISABLE_ENV_FILE
$roundsSetting = $env:ASSISTANT_MAX_TOOL_ROUNDS
$composeArgs = @('-p', 'lae-recurrence-demo', '-f', 'docker-compose.yml', '-f', 'deploy/recurrence-demo.compose.yml')
$fixtureArgs = @('run', '--rm', '--no-deps', '-T', '--entrypoint', 'python', 'query-api', '/recurrence_fixture.py')

function Invoke-DemoCompose {
    docker compose @composeArgs @args
    if ($LASTEXITCODE -ne 0) {
        throw "Docker Compose exited with code $LASTEXITCODE."
    }
}

Push-Location (Split-Path -Parent $PSScriptRoot)
try {
    # Keep the developer's regular .env and Compose project out of this demo.
    $env:COMPOSE_DISABLE_ENV_FILE = '1'
    switch ($Action) {
        'Start' {
            New-Item -ItemType Directory -Path '.recurrence-demo' -Force | Out-Null
            Invoke-DemoCompose up -d --build --wait --wait-timeout 180 query-api jaeger
            if (Test-Path -LiteralPath '.recurrence-demo/first.json') {
                Write-Output 'Demo data already exists. Use Recur or Verify.'
            } elseif ($AutoClose) {
                Invoke-DemoCompose @fixtureArgs start --auto-close
            } else {
                Invoke-DemoCompose @fixtureArgs start
            }
        }
        'Recur' { Invoke-DemoCompose @fixtureArgs recur }
        'Verify' { Invoke-DemoCompose @fixtureArgs verify }
        'Golden' {
            $requiredConfig = @('AZURE_OPENAI_API_KEY', 'AZURE_OPENAI_ENDPOINT', 'LANGFUSE_PUBLIC_KEY', 'LANGFUSE_SECRET_KEY')
            $missingConfig = @($requiredConfig | Where-Object { -not [Environment]::GetEnvironmentVariable($_) })
            if ($missingConfig.Count -gt 0) {
                throw ('Set the Azure OpenAI and Langfuse variables before Golden. Missing ' + ($missingConfig -join ', '))
            }
            if (-not (Test-Path -LiteralPath '.recurrence-demo/recurrence.json')) {
                throw 'Run Recur before Golden.'
            }
            $measurement = "round-$ToolRounds"
            if (Test-Path -LiteralPath ".recurrence-demo/$measurement.csv") {
                throw "The file $measurement.csv already exists. Archive the existing run before retrying."
            }
            $env:ASSISTANT_MAX_TOOL_ROUNDS = "$ToolRounds"
            Invoke-DemoCompose up -d --build --wait --wait-timeout 180 query-api jaeger
            Invoke-DemoCompose exec -T query-api python -c "import os; assert os.environ['ASSISTANT_MAX_TOOL_ROUNDS'] == '$ToolRounds'"
            Invoke-DemoCompose @fixtureArgs verify
            $goldenArgs = @(
                'run', '--rm', '--no-deps', '-T', '--entrypoint', 'python', 'query-api',
                '/recurrence-golden/run_assistant_recurrence.py',
                '--fixture', '/recurrence-output/recurrence.json',
                '--output', "/recurrence-output/$measurement.csv"
            )
            Invoke-DemoCompose @goldenArgs
        }
        'Stop' { Invoke-DemoCompose stop }
    }
} finally {
    $env:COMPOSE_DISABLE_ENV_FILE = $envFileSetting
    $env:ASSISTANT_MAX_TOOL_ROUNDS = $roundsSetting
    Pop-Location
}
