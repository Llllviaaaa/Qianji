# Run on an interactive Windows desktop with the pointer idle, e.g.
# powershell -NoProfile -File scripts/test-computer-background.ps1 -Helper src-tauri/target/debug/qianji.exe
[CmdletBinding()]
param([Parameter(Mandatory)][string] $Helper, [switch] $IncludeHost)

$ErrorActionPreference = 'Stop'
$helperPath = (Get-Item -LiteralPath $Helper).FullName
Add-Type -AssemblyName System.Windows.Forms
$references = @('System.Windows.Forms', 'System.Drawing')
if ($PSVersionTable.PSEdition -eq 'Core') {
    $references += 'System.Windows.Forms.Primitives', 'System.Drawing.Primitives', 'System.ComponentModel.Primitives'
}

if (-not ('QianjiBackgroundFixture' -as [type])) {
    Add-Type -ReferencedAssemblies $references -TypeDefinition @'
using System;
using System.Windows.Forms;

public sealed class QianjiBackgroundFixture : Form {
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();
    protected override bool ShowWithoutActivation { get { return true; } }
    public bool WasActivated { get; private set; }
    public readonly TextBox Field = new TextBox { AccessibleName = "Fixture input" };
    public readonly Label Result = new Label { Text = "Waiting" };
    public readonly CheckBox Option = new CheckBox { Text = "Fixture option" };
    public readonly RadioButton Choice = new RadioButton { Text = "Fixture choice" };
    public readonly ListBox Items = new ListBox();
    public int Clicks { get; private set; }

    public QianjiBackgroundFixture() {
        Text = "Qianji fixture " + Guid.NewGuid().ToString("N");
        ShowInTaskbar = false;
        FormBorderStyle = FormBorderStyle.FixedToolWindow;
        Width = 270;
        Height = 285;
        var button = new Button { Text = "Copy to label" };
        button.Click += delegate { Clicks++; Result.Text = Field.Text; };
        Field.TextChanged += delegate {
            if (Field.Text == "rewrite this") { Field.Text = "changed by app"; }
        };
        Activated += delegate { WasActivated = true; };
        Field.SetBounds(10, 10, 230, 25);
        button.SetBounds(10, 40, 230, 30);
        Result.SetBounds(10, 80, 230, 25);
        Option.SetBounds(10, 110, 230, 25);
        Choice.SetBounds(10, 140, 230, 25);
        Items.SetBounds(10, 170, 230, 55);
        Items.Items.AddRange(new object[] { "First item", "Second item" });
        Controls.AddRange(new Control[] { Field, button, Result, Option, Choice, Items });
    }
}
'@
}

function Assert-BackgroundFixture {
    if ($fixture.WasActivated) { throw 'The test window took focus' }
    if ([QianjiBackgroundFixture]::GetForegroundWindow() -ne $foreground) {
        throw 'The foreground window changed. If this was manual, rerun with the same window active.'
    }
    if ([Windows.Forms.Cursor]::Position -ne $pointer) {
        throw 'The pointer moved during the test. If this was manual, rerun with the pointer idle.'
    }
}

function Invoke-FixtureHelper([hashtable] $Request, [switch] $ExpectError) {
    $process = [Diagnostics.Process]::new()
    $process.StartInfo.FileName = $helperPath
    $process.StartInfo.Arguments = '--computer-helper'
    if ($Request.action -eq 'host_tools') {
        $process.StartInfo.FileName = (Resolve-Path "$PSScriptRoot/../node_modules/bun/bin/bun.exe").Path
        $process.StartInfo.Arguments = '"' + (Join-Path $PSScriptRoot 'test-computer-background-host.ts') + '"'
    }
    $process.StartInfo.UseShellExecute = $false
    $process.StartInfo.CreateNoWindow = $true
    $process.StartInfo.RedirectStandardInput = $true
    $process.StartInfo.RedirectStandardOutput = $true
    $process.StartInfo.StandardOutputEncoding = [Text.Encoding]::UTF8
    $started = $false
    $timer = [Diagnostics.Stopwatch]::StartNew()
    try {
        $started = $process.Start()
        $read = $process.StandardOutput.ReadToEndAsync()
        $json = ConvertTo-Json -InputObject $Request -Compress
        $bytes = [Text.Encoding]::UTF8.GetBytes($json)
        $process.StandardInput.BaseStream.Write($bytes, 0, $bytes.Length)
        $process.StandardInput.Close()
        # Keep the form responsive to UI Automation calls on this thread.
        do {
            [Windows.Forms.Application]::DoEvents()
            Assert-BackgroundFixture
            if ($timer.ElapsedMilliseconds -gt 15000) { throw 'Timed out waiting for the helper' }
        } until ($process.WaitForExit(4))
        $timer.Stop()
        [Windows.Forms.Application]::DoEvents()
        Assert-BackgroundFixture
        $response = ConvertFrom-Json -InputObject ($read.GetAwaiter().GetResult())
        if ($ExpectError) {
            if ($response.ok -ne $false -or -not $response.error) { throw 'Mismatched process ID was not rejected' }
        } elseif ($process.ExitCode -ne 0 -or $response.ok -eq $false) {
            throw "Helper failed on $($Request.action) $($Request.op) $($response.error)"
        }
        $step = if ($ExpectError) { 'reject wrong PID' } elseif ($Request.op) { $Request.op } else { $Request.action }
        Write-Host ("{0,-20} {1,5} ms" -f $step, $timer.ElapsedMilliseconds)
        return $response
    } finally {
        if ($started -and -not $process.HasExited) { $process.Kill() }
        $process.Dispose()
    }
}

$fixture = [QianjiBackgroundFixture]::new()
$pointer = [Windows.Forms.Cursor]::Position
$foreground = [QianjiBackgroundFixture]::GetForegroundWindow()
try {
    $fixture.Show()
    [Windows.Forms.Application]::DoEvents()
    Assert-BackgroundFixture
    $windows = (Invoke-FixtureHelper @{ action = 'list_windows' }).windows
    $window = $windows | Where-Object {
        $_.title -eq $fixture.Text -and $_.handle -eq $fixture.Handle.ToString() -and $_.processId -eq $PID
    }
    if (-not $window) { throw 'Could not identify the test window by title, handle and process ID' }
    $target = @{ windowHandle = $window.handle; processId = $window.processId }
    $observation = Invoke-FixtureHelper ($target + @{ action = 'observe_window' })
    $fields = @($observation.elements | Where-Object { $_.patterns -contains 'value' -and $_.name -eq 'Fixture input' })
    $buttons = @($observation.elements | Where-Object { $_.patterns -contains 'invoke' -and $_.name -eq 'Copy to label' })
    if ($fields.Count -ne 1 -or $buttons.Count -ne 1) { throw 'Expected a single editable field and a matching button' }
    $write = $target + @{ action = 'window_action'; op = 'set_value'; ref = $fields[0].ref; text = 'Background input' }
    $invalid = $write.Clone()
    $invalid.processId = [uint32]::MaxValue
    [void] (Invoke-FixtureHelper $invalid -ExpectError)
    if ($fixture.Field.Text) { throw 'Rejected action changed the field' }
    $rewrite = $write.Clone()
    $rewrite.text = 'rewrite this'
    $mismatch = Invoke-FixtureHelper $rewrite
    if ($mismatch.verified -ne $false -or $fixture.Field.Text -ne 'changed by app') { throw 'A rewritten value should be detected' }
    $written = Invoke-FixtureHelper $write
    if ($written.verified -ne $true -or $written.verification -ne 'value') { throw 'Missing input readback' }
    if ($fixture.Field.Text -ne $write.text) { throw 'The field did not receive the input' }
    $invoked = Invoke-FixtureHelper ($target + @{ action = 'window_action'; op = 'invoke'; ref = $buttons[0].ref })
    if ($null -ne $invoked.verified -or $invoked.verification -ne 'dispatch_only') { throw 'Invoke must not claim a verified outcome' }
    # InvokePattern can return before the click handler runs.
    $wait = [Diagnostics.Stopwatch]::StartNew()
    while ($fixture.Result.Text -ne $write.text -and $wait.ElapsedMilliseconds -lt 1000) {
        [Windows.Forms.Application]::DoEvents()
        Assert-BackgroundFixture
        Start-Sleep -Milliseconds 5
    }
    if ($fixture.Result.Text -ne $write.text -or $fixture.Clicks -ne 1) { throw 'Expected the button to update the label once' }
    $option = $observation.elements | Where-Object { $_.patterns -contains 'toggle' -and $_.name -eq 'Fixture option' }
    $choice = $observation.elements | Where-Object { $_.patterns -contains 'select' -and $_.name -eq 'Fixture choice' }
    if (-not $option -or -not $choice) { throw 'Expected a toggle and a selection item' }
    $toggled = Invoke-FixtureHelper ($target + @{ action = 'window_action'; op = 'toggle'; ref = $option.ref })
    if ($toggled.verified -ne $true -or $toggled.toggleState -ne 'on' -or -not $fixture.Option.Checked) { throw 'Checkbox readback failed' }
    $selected = Invoke-FixtureHelper ($target + @{ action = 'window_action'; op = 'select'; ref = $choice.ref })
    # Some WinForms providers accept Select on a radio button but leave it unchecked.
    # Require the reported outcome to agree with the actual control in either case.
    if ($selected.verified -ne $fixture.Choice.Checked -or $selected.verification -ne 'selection') { throw 'Radio readback did not match the control' }
    Write-Host ('Radio selected ' + $fixture.Choice.Checked)
    $item = $observation.elements | Where-Object { $_.patterns -contains 'select' -and $_.name -eq 'Second item' }
    if ($item) {
        $chosen = Invoke-FixtureHelper ($target + @{ action = 'window_action'; op = 'select'; ref = $item.ref })
        if ($chosen.verified -ne $true -or $chosen.verification -ne 'selection' -or $fixture.Items.SelectedIndex -ne 1) { throw 'List item readback failed' }
    } elseif ($PSVersionTable.PSEdition -eq 'Desktop') {
        Write-Host 'Legacy .NET Framework list items lack UIA runtime IDs. Use pwsh to also check list selection.'
    } else { throw 'Expected a selectable list item' }
    $updated = Invoke-FixtureHelper ($target + @{ action = 'observe_window' })
    if (-not ($updated.elements | Where-Object { $_.name -eq 'Fixture option' -and $_.toggleState -eq 'on' })) { throw 'Missing updated toggle state' }
    if (-not ($updated.elements | Where-Object { $_.name -eq 'Fixture choice' -and $_.selected -eq $fixture.Choice.Checked })) { throw 'Missing radio state' }
    if ($item -and -not ($updated.elements | Where-Object { $_.name -eq 'Second item' -and $_.selected -eq $true })) { throw 'Missing updated selection state' }
    if ($IncludeHost) {
        $hostResult = Invoke-FixtureHelper ($target + @{ action = 'host_tools'; helper = $helperPath; title = $fixture.Text })
        if ($fixture.Result.Text -ne $hostResult.finalText) { throw 'The Host did not update the label' }
        Write-Host ('Host timings in ms ' + (ConvertTo-Json -InputObject $hostResult.timings -Compress))
    }
    Assert-BackgroundFixture
    Write-Host 'PASS. Verified background control outcomes without activation or observed pointer movement.'
} finally {
    $fixture.Dispose()
}
