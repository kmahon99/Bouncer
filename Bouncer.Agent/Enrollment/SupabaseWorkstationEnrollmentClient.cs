using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace Bouncer.Enrollment;

public sealed class SupabaseWorkstationEnrollmentClient(HttpClient httpClient, IWorkstationCredentialStore? credentialStore = null)
{
    public async Task<WorkstationEnrollmentResult> SubmitOrRefreshAsync(
        string supabaseUrl,
        string publishableKey,
        string email,
        string password,
        string deviceName,
        Guid requestId,
        CancellationToken cancellationToken,
        bool rotateCredential = false)
    {
        var baseUri = GetBaseUri(supabaseUrl);

        if (string.IsNullOrWhiteSpace(publishableKey) || string.IsNullOrWhiteSpace(email) || string.IsNullOrEmpty(password))
            throw new ArgumentException("Enter the Supabase project key, employee email, and password.");

        if (string.IsNullOrWhiteSpace(deviceName) || deviceName.Length > 120)
            throw new ArgumentException("The workstation name must be between 1 and 120 characters.", nameof(deviceName));
        if (requestId == Guid.Empty)
            throw new ArgumentException("A workstation request identifier is required.", nameof(requestId));

        var authUri = new Uri(baseUri, "auth/v1/token?grant_type=password");
        using var authRequest = new HttpRequestMessage(HttpMethod.Post, authUri);
        authRequest.Headers.Add("apikey", publishableKey.Trim());
        authRequest.Content = JsonContent(new { email = email.Trim(), password });

        using var authResponse = await httpClient.SendAsync(authRequest, cancellationToken);
        if (!authResponse.IsSuccessStatusCode)
            throw new EnrollmentRequestException($"Sign-in failed (HTTP {(int)authResponse.StatusCode}). Check the account and try again.");

        JsonDocument authJson;
        try
        {
            authJson = await JsonDocument.ParseAsync(await authResponse.Content.ReadAsStreamAsync(cancellationToken), cancellationToken: cancellationToken);
        }
        catch (JsonException)
        {
            throw new EnrollmentRequestException("The sign-in service returned an unreadable response.");
        }

        using (authJson)
        {
            if (!authJson.RootElement.TryGetProperty("access_token", out var tokenElement) ||
                tokenElement.ValueKind != JsonValueKind.String || string.IsNullOrWhiteSpace(tokenElement.GetString()))
                throw new EnrollmentRequestException("Sign-in succeeded but the server did not return a session token.");

            var registrationUri = new Uri(baseUri, "rest/v1/rpc/register_employee_workstation");
            using var registrationRequest = new HttpRequestMessage(HttpMethod.Post, registrationUri);
            registrationRequest.Headers.Add("apikey", publishableKey.Trim());
            registrationRequest.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokenElement.GetString());
            registrationRequest.Content = JsonContent(new { p_device_name = deviceName.Trim(), p_request_id = requestId });

            using var registrationResponse = await httpClient.SendAsync(registrationRequest, cancellationToken);
            if (!registrationResponse.IsSuccessStatusCode)
                throw new EnrollmentRequestException($"Workstation request was not submitted (HTTP {(int)registrationResponse.StatusCode}). Check that this account is linked to an active employee profile.");

            var responseText = await registrationResponse.Content.ReadAsStringAsync(cancellationToken);
            try
            {
                using var responseJson = JsonDocument.Parse(responseText);
                var id = responseJson.RootElement.ValueKind == JsonValueKind.String
                    ? responseJson.RootElement.GetString()
                    : responseJson.RootElement.TryGetProperty("installation_id", out var idElement) ? idElement.GetString() : null;
                if (!Guid.TryParse(id, out var installationId))
                    throw new EnrollmentRequestException("The server response did not include a valid workstation request ID.");
                using var statusRequest = new HttpRequestMessage(HttpMethod.Post,
                    new Uri(baseUri, "rest/v1/rpc/get_employee_workstation_enrollment"));
                statusRequest.Headers.Add("apikey", publishableKey.Trim());
                statusRequest.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokenElement.GetString());
                statusRequest.Content = JsonContent(new { p_request_id = requestId });

                using var statusResponse = await httpClient.SendAsync(statusRequest, cancellationToken);
                if (!statusResponse.IsSuccessStatusCode)
                    throw new EnrollmentRequestException($"The request was submitted, but its review status could not be loaded (HTTP {(int)statusResponse.StatusCode}). Sign in again to refresh it.");

                var status = await ParseEnrollmentStatusAsync(statusResponse, cancellationToken);
                if (status is null || !Guid.TryParse(status.InstallationId, out var statusInstallationId) || statusInstallationId != installationId)
                    throw new EnrollmentRequestException("The server did not return the status for this workstation request.");

                var result = new WorkstationEnrollmentResult(installationId.ToString(), status);
                if (credentialStore is null || !status.Active ||
                    !status.SiteReviews.Any(site => string.Equals(site.Status, "approved", StringComparison.Ordinal)))
                    return result;

                var credential = rotateCredential ? null : credentialStore.TryLoad(installationId.ToString());
                if (rotateCredential || credential is null)
                {
                    using var credentialRequest = new HttpRequestMessage(HttpMethod.Post,
                        new Uri(baseUri, "rest/v1/rpc/issue_employee_workstation_credential"));
                    credentialRequest.Headers.Add("apikey", publishableKey.Trim());
                    credentialRequest.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokenElement.GetString());
                    credentialRequest.Content = JsonContent(new { p_request_id = requestId, p_rotate = rotateCredential });
                    using var credentialResponse = await httpClient.SendAsync(credentialRequest, cancellationToken);
                    if (!credentialResponse.IsSuccessStatusCode)
                        throw new EnrollmentRequestException("The workstation is approved, but its device credential could not be issued. Try again or ask the site administrator for help.");

                    var issued = await ParseCredentialResponseAsync(credentialResponse, cancellationToken);
                    if (issued.State == "already_issued")
                        return result with { CredentialRotationRequired = true };
                    if (issued.State is not ("issued" or "rotated") || !IsValidCredential(issued.Credential))
                        throw new EnrollmentRequestException("The credential service returned an invalid workstation credential response.");

                    credential = issued.Credential!;
                    credentialStore.Save(installationId.ToString(), credential);
                }

                var checkIn = await CheckInAsync(baseUri, installationId.ToString(), credential, cancellationToken);
                if (checkIn.CheckedInAt is null)
                    throw new EnrollmentRequestException("The workstation credential was saved, but authenticated check-in failed. Retry when the local Bouncer service is available.");

                return result with { DeviceConnectionState = "connected", CheckedInAt = checkIn.CheckedInAt, ActiveIncidents = checkIn.ActiveIncidents };
            }
            catch (JsonException)
            {
                throw new EnrollmentRequestException("The server returned an unreadable workstation request response.");
            }
        }
    }

    public async Task MonitorCheckInsAsync(
        string supabaseUrl,
        string installationId,
        TimeSpan interval,
        Action<WorkstationCheckInUpdate> report,
        CancellationToken cancellationToken)
    {
        var baseUri = GetBaseUri(supabaseUrl);
        using var timer = new PeriodicTimer(interval);
        try
        {
            while (await timer.WaitForNextTickAsync(cancellationToken))
            {
                var update = await RefreshCheckInAsync(baseUri, installationId, cancellationToken);
                cancellationToken.ThrowIfCancellationRequested();
                report(update);
                if (!update.WillRetry) return;
            }
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            // Window close and manual credential operations stop the loop.
        }
    }

    private async Task<WorkstationCheckInUpdate> RefreshCheckInAsync(
        Uri baseUri, string installationId, CancellationToken cancellationToken)
    {
        string? credential;
        try
        {
            credential = credentialStore?.TryLoad(installationId);
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException or CryptographicException)
        {
            return new WorkstationCheckInUpdate(null, false);
        }
        if (!IsValidCredential(credential)) return new WorkstationCheckInUpdate(null, false);

        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(10));
        try
        {
            var checkIn = await CheckInAsync(baseUri, installationId, credential!, timeout.Token);
            return new WorkstationCheckInUpdate(checkIn.CheckedInAt, !checkIn.CredentialRejected, checkIn.ActiveIncidents);
        }
        catch (Exception exception) when (exception is HttpRequestException or OperationCanceledException or EnrollmentRequestException)
        {
            cancellationToken.ThrowIfCancellationRequested();
            return new WorkstationCheckInUpdate(null, true);
        }
    }

    private async Task<WorkstationCheckIn> CheckInAsync(
        Uri baseUri, string installationId, string credential, CancellationToken cancellationToken)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, new Uri(baseUri, "functions/v1/workstation-check-in"));
        request.Headers.Add("x-workstation-credential", credential);
        using var response = await httpClient.SendAsync(request, cancellationToken);
        if (!response.IsSuccessStatusCode)
            return new WorkstationCheckIn(null, response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden);
        return await ParseCheckInResponseAsync(response, installationId, cancellationToken);
    }

    private static Uri GetBaseUri(string supabaseUrl)
    {
        if (!Uri.TryCreate(supabaseUrl.Trim().TrimEnd('/'), UriKind.Absolute, out var baseUri) ||
            (baseUri.Scheme != Uri.UriSchemeHttps && !(baseUri.Scheme == Uri.UriSchemeHttp && IsLoopback(baseUri))))
            throw new ArgumentException("Use an HTTPS Supabase URL. HTTP is allowed only for a local development server.", nameof(supabaseUrl));
        return baseUri;
    }

    private static async Task<IssuedCredential> ParseCredentialResponseAsync(
        HttpResponseMessage response,
        CancellationToken cancellationToken)
    {
        try
        {
            using var json = await JsonDocument.ParseAsync(
                await response.Content.ReadAsStreamAsync(cancellationToken), cancellationToken: cancellationToken);
            return new IssuedCredential(
                json.RootElement.GetProperty("state").GetString() ?? "",
                json.RootElement.TryGetProperty("credential", out var credential) && credential.ValueKind == JsonValueKind.String
                    ? credential.GetString()
                    : null);
        }
        catch (JsonException)
        {
            throw new EnrollmentRequestException("The credential service returned an unreadable response.");
        }
        catch (InvalidOperationException)
        {
            throw new EnrollmentRequestException("The credential service returned an unreadable response.");
        }
        catch (KeyNotFoundException)
        {
            throw new EnrollmentRequestException("The credential service returned an incomplete response.");
        }
    }

    private static async Task<WorkstationCheckIn> ParseCheckInResponseAsync(
        HttpResponseMessage response,
        string expectedInstallationId,
        CancellationToken cancellationToken)
    {
        try
        {
            using var json = await JsonDocument.ParseAsync(
                await response.Content.ReadAsStreamAsync(cancellationToken), cancellationToken: cancellationToken);
            var root = json.RootElement;
            var installationId = root.GetProperty("installationId").GetString();
            var state = root.GetProperty("state").GetString();
            var checkedInAt = root.GetProperty("checkedInAt").GetString();
            if (!string.Equals(installationId, expectedInstallationId, StringComparison.OrdinalIgnoreCase) ||
                state != "active" || string.IsNullOrWhiteSpace(checkedInAt))
                throw new EnrollmentRequestException("The check-in response did not match this workstation.");
            var incidents = root.TryGetProperty("activeIncidents", out var active)
                ? active.EnumerateArray().Select(ParseIncident).ToArray()
                : null;
            return new WorkstationCheckIn(checkedInAt, ActiveIncidents: incidents);
        }
        catch (JsonException)
        {
            throw new EnrollmentRequestException("The check-in service returned an unreadable response.");
        }
        catch (InvalidOperationException)
        {
            throw new EnrollmentRequestException("The check-in service returned an unreadable response.");
        }
        catch (KeyNotFoundException)
        {
            throw new EnrollmentRequestException("The check-in service returned an incomplete response.");
        }
    }

    private static WorkstationIncident ParseIncident(JsonElement item)
    {
        var id = item.GetProperty("incidentId").GetString();
        var workplaceId = item.GetProperty("workplaceId").GetString();
        var workplaceName = item.GetProperty("workplaceName").GetString();
        var title = item.GetProperty("title").GetString();
        var instructions = item.GetProperty("instructions").GetString();
        if (!Guid.TryParse(id, out _) || !Guid.TryParse(workplaceId, out _) ||
            string.IsNullOrWhiteSpace(workplaceName) || string.IsNullOrWhiteSpace(title) || string.IsNullOrWhiteSpace(instructions))
            throw new EnrollmentRequestException("The check-in response contained incomplete incident instructions.");

        return new WorkstationIncident(id!, workplaceId!, workplaceName, title, instructions);
    }

    private static bool IsValidCredential(string? credential) =>
        credential is { Length: 69 } && credential.StartsWith("bwc1_", StringComparison.Ordinal) &&
        credential.AsSpan(5).IndexOfAnyExcept("0123456789abcdef") == -1;

    private static async Task<WorkstationEnrollmentStatus?> ParseEnrollmentStatusAsync(
        HttpResponseMessage response,
        CancellationToken cancellationToken)
    {
        try
        {
            using var json = await JsonDocument.ParseAsync(
                await response.Content.ReadAsStreamAsync(cancellationToken),
                cancellationToken: cancellationToken);
            if (json.RootElement.ValueKind == JsonValueKind.Null)
                return null;

            var root = json.RootElement;
            var sites = root.GetProperty("site_reviews").EnumerateArray()
                .Select(site => new WorkstationSiteReview(
                    site.GetProperty("workplace_id").GetString() ?? "",
                    site.GetProperty("workplace_name").GetString() ?? "",
                    site.GetProperty("status").GetString() ?? ""))
                .ToArray();
            return new WorkstationEnrollmentStatus(
                root.GetProperty("installation_id").GetString() ?? "",
                root.GetProperty("active").GetBoolean(),
                root.GetProperty("enrollment_status").GetString() ?? "",
                sites);
        }
        catch (JsonException)
        {
            throw new EnrollmentRequestException("The server returned an unreadable enrollment status.");
        }
        catch (InvalidOperationException)
        {
            throw new EnrollmentRequestException("The server returned an unreadable enrollment status.");
        }
        catch (KeyNotFoundException)
        {
            throw new EnrollmentRequestException("The server returned an incomplete enrollment status.");
        }
    }

    private static StringContent JsonContent<T>(T value) =>
        new(JsonSerializer.Serialize(value), Encoding.UTF8, "application/json");

    private static bool IsLoopback(Uri uri) =>
        uri.IsLoopback || string.Equals(uri.Host, "localhost", StringComparison.OrdinalIgnoreCase);

    private sealed record IssuedCredential(string State, string? Credential);
    private sealed record WorkstationCheckIn(
        string? CheckedInAt, bool CredentialRejected = false, IReadOnlyList<WorkstationIncident>? ActiveIncidents = null);
}
