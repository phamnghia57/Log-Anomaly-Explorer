param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('Start', 'Recur', 'Verify', 'Stop')]
    [string]$Action,
    [switch]$AutoClose
)

$ErrorActionPreference = 'Stop'
$envFileSetting = $env:COMPOSE_DISABLE_ENV_FILE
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
        'Stop' { Invoke-DemoCompose stop }
    }
} finally {
    $env:COMPOSE_DISABLE_ENV_FILE = $envFileSetting
    Pop-Location
}
