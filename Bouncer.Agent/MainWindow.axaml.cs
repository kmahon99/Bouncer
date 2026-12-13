using System;
using System.Linq;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using Avalonia.Controls;
using Bouncer.Enrollment;

namespace Bouncer;

public partial class MainWindow : Window
{
    private static readonly HttpClient HttpClient = new(new HttpClientHandler { AllowAutoRedirect = false });
    private static readonly TimeSpan CheckInInterval = TimeSpan.FromMinutes(1);
    private const string PeriodicCheckInStatus = "\nBouncer checks in about once a minute while this window is open.";
    private readonly IWorkstationCredentialStore _credentialStore = new WindowsDpapiWorkstationCredentialStore();
    private readonly SupabaseWorkstationEnrollmentClient _enrollmentClient;
    private readonly WorkstationEnrollmentRequestIdStore _requestIdStore = new();
    private readonly CancellationTokenSource _windowLifetime = new();
    private CancellationTokenSource? _checkInCancellation;
    private Task _checkInTask = Task.CompletedTask;
    private WorkstationIncidentDisplay _incidentDisplay = new();
    private (string Url, string InstallationId)? _incidentScope;

    public MainWindow()
    {
        InitializeComponent();
        _enrollmentClient = new SupabaseWorkstationEnrollmentClient(HttpClient, _credentialStore);
        SupabaseUrlBox.Text = Environment.GetEnvironmentVariable("BOUNCER_SUPABASE_URL") ?? "";
        PublishableKeyBox.Text = Environment.GetEnvironmentVariable("BOUNCER_SUPABASE_PUBLISHABLE_KEY") ?? "";
        DeviceNameBox.Text = Environment.MachineName;
        StatusText.Text = "Sign in to submit or refresh this workstation’s site-review status.";
        Closed += async (_, _) =>
        {
            _windowLifetime.Cancel();
            await StopPeriodicCheckInsAsync();
            _windowLifetime.Dispose();
        };
    }

    private async void OnRequestEnrollmentClick(object? sender, Avalonia.Interactivity.RoutedEventArgs e)
    {
        await RunEnrollmentCheckAsync(rotateCredential: false);
    }

    private async void OnRotateCredentialClick(object? sender, Avalonia.Interactivity.RoutedEventArgs e)
    {
        await RunEnrollmentCheckAsync(rotateCredential: true);
    }

    private async Task RunEnrollmentCheckAsync(bool rotateCredential)
    {
        RequestButton.IsEnabled = false;
        RotateCredentialButton.IsEnabled = false;
        StatusText.Text = rotateCredential
            ? "Signing in and rotating the workstation credential…"
            : "Signing in and checking site-review status…";
        var password = PasswordBox.Text ?? "";
        PasswordBox.Text = "";
        var supabaseUrl = SupabaseUrlBox.Text ?? "";
        var cancellationToken = _windowLifetime.Token;

        try
        {
            await StopPeriodicCheckInsAsync();
            cancellationToken.ThrowIfCancellationRequested();
            RenderIncidentState(new WorkstationCheckInUpdate(null, true));
            var requestId = _requestIdStore.GetOrCreateRequestId();
            var result = await _enrollmentClient.SubmitOrRefreshAsync(
                supabaseUrl,
                PublishableKeyBox.Text ?? "",
                EmailBox.Text ?? "",
                password,
                Environment.MachineName,
                Guid.Parse(requestId),
                cancellationToken,
                rotateCredential);
            cancellationToken.ThrowIfCancellationRequested();
            var scope = (supabaseUrl.Trim().TrimEnd('/'), result.InstallationId);
            if (_incidentScope != scope)
            {
                _incidentDisplay = new WorkstationIncidentDisplay();
                _incidentScope = scope;
            }
            RenderIncidentState(new WorkstationCheckInUpdate(result.CheckedInAt, true, result.ActiveIncidents));
            StatusText.Text = FormatEnrollmentStatus(result);
            RequestButton.Content = "Check enrollment status";
            RotateCredentialButton.IsVisible = result.Status.Active &&
                result.Status.SiteReviews.Any(site => site.Status == "approved");
            if (result.DeviceConnectionState == "connected")
            {
                StatusText.Text += PeriodicCheckInStatus;
                StartPeriodicCheckIns(supabaseUrl, result, cancellationToken);
            }
        }
        catch (EnrollmentRequestException exception)
        {
            StatusText.Text = exception.Message;
        }
        catch (ArgumentException exception)
        {
            StatusText.Text = exception.Message;
        }
        catch (HttpRequestException)
        {
            StatusText.Text = "Could not reach the Bouncer sign-in service. Check the project URL and network connection.";
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested) { }
        catch (TaskCanceledException)
        {
            StatusText.Text = "The request timed out. Check your connection before trying again.";
        }
        catch (System.IO.IOException)
        {
            StatusText.Text = "Bouncer could not save its protected workstation data. Check your Windows profile and try again.";
        }
        catch (UnauthorizedAccessException)
        {
            StatusText.Text = "Bouncer cannot access protected workstation data. Check Windows profile permissions and try again.";
        }
        catch (System.Security.Cryptography.CryptographicException)
        {
            StatusText.Text = "Windows could not protect the workstation credential for this user profile. No device check-in was completed.";
        }
        finally
        {
            if (!cancellationToken.IsCancellationRequested)
            {
                RequestButton.IsEnabled = true;
                RotateCredentialButton.IsEnabled = true;
            }
        }
    }

    private void StartPeriodicCheckIns(
        string supabaseUrl, WorkstationEnrollmentResult enrollment, CancellationToken windowToken)
    {
        _checkInCancellation = CancellationTokenSource.CreateLinkedTokenSource(windowToken);
        _checkInTask = _enrollmentClient.MonitorCheckInsAsync(
            supabaseUrl, enrollment.InstallationId, CheckInInterval, update =>
            {
                RenderIncidentState(update);
                if (update.CheckedInAt is not null)
                    enrollment = enrollment with { CheckedInAt = update.CheckedInAt };

                var connection = update.CheckedInAt is not null ? PeriodicCheckInStatus : update.WillRetry
                    ? "\nCould not confirm connectivity. Bouncer will retry automatically."
                    : "\nPeriodic check-in stopped. Sign in to check enrollment or rotate the credential.";
                StatusText.Text = FormatEnrollmentStatus(enrollment) + connection;
            }, _checkInCancellation.Token);
    }

    private void RenderIncidentState(WorkstationCheckInUpdate update)
    {
        _incidentDisplay.Observe(update);
        IncidentPanel.IsVisible = _incidentDisplay.Incidents.Count > 0;
        if (!IncidentPanel.IsVisible) return;

        var status = _incidentDisplay.Verified
            ? "Active incident instructions"
            : "Connection status unknown. Showing the last verified incident instructions.";
        var instructions = _incidentDisplay.Incidents.Select(incident =>
            $"{incident.WorkplaceName} · {incident.Title}\n{incident.Instructions}");
        IncidentText.Text = $"{status}\n\n{string.Join("\n\n", instructions)}";
    }

    private async Task StopPeriodicCheckInsAsync()
    {
        var cancellation = _checkInCancellation;
        if (cancellation is null) return;
        _checkInCancellation = null;
        cancellation.Cancel();
        try
        {
            await _checkInTask;
        }
        finally
        {
            cancellation.Dispose();
        }
    }

    private static string FormatEnrollmentStatus(WorkstationEnrollmentResult result)
    {
        if (!result.Status.Active)
            return $"Workstation request {result.InstallationId}: inactive. Contact your Bouncer administrator.";

        if (result.Status.SiteReviews.Count == 0)
            return $"Workstation request {result.InstallationId}: no site reviews are associated with this request. Contact your Bouncer administrator.";

        var siteLines = result.Status.SiteReviews.Select(site =>
            $"{site.WorkplaceName}: {site.Status switch
            {
                "pending" => "awaiting admin review",
                "approved" => "approved for this site",
                "rejected" => "not approved for this site",
                _ => "status unavailable"
            }}");
        var status = $"Workstation request {result.InstallationId}\n{string.Join(Environment.NewLine, siteLines)}";
        if (result.CredentialRotationRequired)
            return $"{status}\nA workstation credential already exists but is not stored in this Windows profile. Rotate it to restore this agent's connection.";
        if (result.DeviceConnectionState == "connected")
            return $"{status}\nLast authenticated workstation check-in: {result.CheckedInAt}.";
        return $"{status}\nSite approval does not enable an incident command connection.";
    }
}
