using System.Net;
using System.Text;
using Bouncer.Enrollment;
using Microsoft.VisualStudio.TestTools.UnitTesting;

namespace Bouncer.Agent.Tests;

[TestClass]
public class SupabaseWorkstationEnrollmentClientTests
{
    [TestMethod]
    public void IncidentDisplay_PreservesLastVerifiedInstructionsDuringFailureAndIgnoresOlderState()
    {
        var display = new WorkstationIncidentDisplay();
        var drill = new WorkstationIncident("1", "2", "Demo Office", "Fire drill", "Use the east exit.");
        display.Observe(new WorkstationCheckInUpdate("2026-12-13T10:01:00Z", true, [drill]));
        Assert.IsTrue(display.Verified);
        Assert.AreEqual(drill, display.Incidents[0]);
        display.Observe(new WorkstationCheckInUpdate(null, true));
        Assert.IsFalse(display.Verified);
        Assert.AreEqual(drill, display.Incidents[0]);
        display.Observe(new WorkstationCheckInUpdate("2026-12-13T10:02:00Z", true, []));
        Assert.IsTrue(display.Verified);
        Assert.AreEqual(0, display.Incidents.Count);
        display.Observe(new WorkstationCheckInUpdate("2026-12-13T10:01:00Z", true, [drill]));
        Assert.AreEqual(0, display.Incidents.Count);
    }

    [TestMethod]
    public async Task PeriodicCheckIn_RetriesAConnectionFailureWithoutEmployeeSignIn()
    {
        const string installationId = "9b78d11a-18ce-4a8c-9d55-6ae5f18f03e2";
        const string credential = "bwc1_0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
        const string confirmedAt = "2026-12-13T10:00:00Z";
        const string endedAt = "2026-12-13T10:01:00Z";
        var drill = new WorkstationIncident("68af62b1-c22c-4c0d-a91e-932c81c975a1", "085eb159-ffa0-4fc7-8cb2-50a19ab39645",
            "Demo Office", "Fire drill", "Use the east exit.");
        var store = new FakeCredentialStore();
        store.Save(installationId, credential);
        var handler = new RecordingHandler(
            _ => throw new HttpRequestException("Temporary network interruption"),
            _ => Json(HttpStatusCode.OK, System.Text.Json.JsonSerializer.Serialize(new {
                installationId, state = "active", checkedInAt = confirmedAt,
                activeIncidents = new[] { new { incidentId = drill.IncidentId, workplaceId = drill.WorkplaceId,
                    workplaceName = drill.WorkplaceName, title = drill.Title, instructions = drill.Instructions } }
            })),
            _ => Json(HttpStatusCode.OK, $"{{\"installationId\":\"{installationId}\",\"state\":\"active\",\"checkedInAt\":\"{endedAt}\",\"activeIncidents\":[]}}"),
            _ => Json(HttpStatusCode.Unauthorized, "{}"));
        using var http = new HttpClient(handler);
        using var stop = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        var client = new SupabaseWorkstationEnrollmentClient(http, store);
        var updates = new List<WorkstationCheckInUpdate>();

        await client.MonitorCheckInsAsync("http://127.0.0.1:54521", installationId,
            TimeSpan.FromMilliseconds(10), updates.Add, stop.Token);

        Assert.AreEqual(4, updates.Count);
        Assert.AreEqual(new WorkstationCheckInUpdate(null, true), updates[0]);
        Assert.AreEqual(confirmedAt, updates[1].CheckedInAt);
        Assert.AreEqual(drill, updates[1].ActiveIncidents![0]);
        Assert.AreEqual(endedAt, updates[2].CheckedInAt);
        Assert.AreEqual(0, updates[2].ActiveIncidents!.Count);
        Assert.AreEqual(new WorkstationCheckInUpdate(null, false), updates[3]);
        Assert.AreEqual(4, handler.Requests.Count);
        Assert.IsTrue(handler.Requests.All(request =>
            request.PathAndQuery == "/functions/v1/workstation-check-in" &&
            request.WorkstationCredential == credential && request.Authorization == "" && request.Body == ""));
    }

    [TestMethod]
    public async Task PeriodicCheckIn_CancellationStopsFurtherRequests()
    {
        const string installationId = "9b78d11a-18ce-4a8c-9d55-6ae5f18f03e2";
        var store = new FakeCredentialStore();
        store.Save(installationId, "bwc1_" + new string('a', 64));
        var handler = new RecordingHandler(_ => Json(HttpStatusCode.ServiceUnavailable, "{}"));
        using var http = new HttpClient(handler);
        using var stop = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        var client = new SupabaseWorkstationEnrollmentClient(http, store);

        await client.MonitorCheckInsAsync("http://127.0.0.1:54521", installationId,
            TimeSpan.FromMilliseconds(10), _ => stop.Cancel(), stop.Token);

        Assert.AreEqual(1, handler.Requests.Count);
    }

    [TestMethod]
    public async Task RequestAsync_AuthenticatesThenSubmitsCurrentMachineName()
    {
        var handler = new RecordingHandler(
            _ => Json(HttpStatusCode.OK, "{\"access_token\":\"test-access-token\"}"),
            _ => Json(HttpStatusCode.OK, "\"9b78d11a-18ce-4a8c-9d55-6ae5f18f03e2\""),
            _ => Json(HttpStatusCode.OK, StatusJson));
        using var http = new HttpClient(handler);
        var client = new SupabaseWorkstationEnrollmentClient(http);
        var requestId = Guid.Parse("7f6b1015-0bcd-4f19-9051-0030a10dc5c4");

        var result = await client.SubmitOrRefreshAsync(
            "http://127.0.0.1:54521", "public-test-key", "employee@example.test", "password",
            "WORKSTATION-1", requestId, CancellationToken.None);

        Assert.AreEqual("9b78d11a-18ce-4a8c-9d55-6ae5f18f03e2", result.InstallationId);
        Assert.AreEqual("pending", result.Status.EnrollmentStatus);
        Assert.AreEqual("Alpha Office", result.Status.SiteReviews[0].WorkplaceName);
        Assert.AreEqual("pending", result.Status.SiteReviews[0].Status);
        Assert.AreEqual("approved", result.Status.SiteReviews[1].Status);
        Assert.AreEqual(3, handler.Requests.Count);
        Assert.AreEqual("/auth/v1/token?grant_type=password", handler.Requests[0].PathAndQuery);
        Assert.AreEqual("/rest/v1/rpc/register_employee_workstation", handler.Requests[1].PathAndQuery);
        Assert.AreEqual("Bearer test-access-token", handler.Requests[1].Authorization);
        StringAssert.Contains(handler.Requests[1].Body, requestId.ToString());
        StringAssert.Contains(handler.Requests[1].Body, "WORKSTATION-1");
        Assert.IsFalse(handler.Requests[1].Body.Contains("password", StringComparison.OrdinalIgnoreCase));
        Assert.AreEqual("/rest/v1/rpc/get_employee_workstation_enrollment", handler.Requests[2].PathAndQuery);
        Assert.AreEqual("Bearer test-access-token", handler.Requests[2].Authorization);
    }

    [TestMethod]
    public async Task RequestAsync_IssuesAndChecksInCredentialOnlyAfterSiteApproval()
    {
        const string credential = "bwc1_0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
        var handler = new RecordingHandler(
            _ => Json(HttpStatusCode.OK, "{\"access_token\":\"test-access-token\"}"),
            _ => Json(HttpStatusCode.OK, "\"9b78d11a-18ce-4a8c-9d55-6ae5f18f03e2\""),
            _ => Json(HttpStatusCode.OK, StatusJson),
            _ => Json(HttpStatusCode.OK, $"{{\"state\":\"issued\",\"credential\":\"{credential}\"}}"),
            _ => Json(HttpStatusCode.OK, "{\"installationId\":\"9b78d11a-18ce-4a8c-9d55-6ae5f18f03e2\",\"state\":\"active\",\"checkedInAt\":\"2026-12-08T12:00:00Z\"}"));
        var store = new FakeCredentialStore();
        using var http = new HttpClient(handler);
        var client = new SupabaseWorkstationEnrollmentClient(http, store);

        var result = await client.SubmitOrRefreshAsync(
            "http://127.0.0.1:54521", "public-test-key", "employee@example.test", "password",
            "WORKSTATION-1", Guid.Parse("7f6b1015-0bcd-4f19-9051-0030a10dc5c4"), CancellationToken.None);

        Assert.AreEqual("connected", result.DeviceConnectionState);
        Assert.AreEqual("2026-12-08T12:00:00Z", result.CheckedInAt);
        Assert.AreEqual(credential, store.SavedCredential);
        Assert.AreEqual(5, handler.Requests.Count);
        Assert.AreEqual("/rest/v1/rpc/issue_employee_workstation_credential", handler.Requests[3].PathAndQuery);
        Assert.IsFalse(handler.Requests[3].Body.Contains(credential, StringComparison.Ordinal));
        Assert.AreEqual("/functions/v1/workstation-check-in", handler.Requests[4].PathAndQuery);
        Assert.AreEqual(credential, handler.Requests[4].WorkstationCredential);
        Assert.AreEqual("Bearer test-access-token", handler.Requests[3].Authorization);
    }

    [TestMethod]
    public async Task RequestAsync_DoesNotIssueCredentialWhenNoSiteIsApproved()
    {
        var pendingStatus = StatusJson.Replace("\"approved\"", "\"pending\"", StringComparison.Ordinal);
        var handler = new RecordingHandler(
            _ => Json(HttpStatusCode.OK, "{\"access_token\":\"test-access-token\"}"),
            _ => Json(HttpStatusCode.OK, "\"9b78d11a-18ce-4a8c-9d55-6ae5f18f03e2\""),
            _ => Json(HttpStatusCode.OK, pendingStatus));
        var store = new FakeCredentialStore();
        using var http = new HttpClient(handler);
        var client = new SupabaseWorkstationEnrollmentClient(http, store);

        var result = await client.SubmitOrRefreshAsync(
            "http://127.0.0.1:54521", "public-test-key", "employee@example.test", "password",
            "WORKSTATION-1", Guid.NewGuid(), CancellationToken.None);

        Assert.IsNull(result.DeviceConnectionState);
        Assert.AreEqual(3, handler.Requests.Count);
        Assert.IsNull(store.SavedCredential);
    }

    [TestMethod]
    public async Task RequestAsync_RequestsExplicitRotationWhenServerCredentialIsMissingLocally()
    {
        var handler = new RecordingHandler(
            _ => Json(HttpStatusCode.OK, "{\"access_token\":\"test-access-token\"}"),
            _ => Json(HttpStatusCode.OK, "\"9b78d11a-18ce-4a8c-9d55-6ae5f18f03e2\""),
            _ => Json(HttpStatusCode.OK, StatusJson),
            _ => Json(HttpStatusCode.OK, "{\"state\":\"already_issued\",\"credential\":null}"));
        var store = new FakeCredentialStore();
        using var http = new HttpClient(handler);
        var client = new SupabaseWorkstationEnrollmentClient(http, store);

        var result = await client.SubmitOrRefreshAsync(
            "http://127.0.0.1:54521", "public-test-key", "employee@example.test", "password",
            "WORKSTATION-1", Guid.NewGuid(), CancellationToken.None);

        Assert.IsTrue(result.CredentialRotationRequired);
        Assert.AreEqual("/rest/v1/rpc/issue_employee_workstation_credential", handler.Requests[3].PathAndQuery);
        Assert.AreEqual(4, handler.Requests.Count);
    }

    [TestMethod]
    public async Task RequestAsync_RejectsRemoteHttpBeforeSendingCredentials()
    {
        var handler = new RecordingHandler(_ => Json(HttpStatusCode.OK, "{}"));
        using var http = new HttpClient(handler);
        var client = new SupabaseWorkstationEnrollmentClient(http);

        await Assert.ThrowsExceptionAsync<ArgumentException>(() => client.SubmitOrRefreshAsync(
            "http://192.168.1.2:54521", "public-test-key", "employee@example.test", "password",
            "WORKSTATION-1", Guid.NewGuid(), CancellationToken.None));

        Assert.AreEqual(0, handler.Requests.Count);
    }

    [TestMethod]
    public async Task RequestAsync_DoesNotRegisterWhenAuthenticationFails()
    {
        var handler = new RecordingHandler(_ => Json(HttpStatusCode.Unauthorized, "{}"));
        using var http = new HttpClient(handler);
        var client = new SupabaseWorkstationEnrollmentClient(http);

        var error = await Assert.ThrowsExceptionAsync<EnrollmentRequestException>(() => client.SubmitOrRefreshAsync(
            "https://example.supabase.co", "public-test-key", "employee@example.test", "wrong-password",
            "WORKSTATION-1", Guid.NewGuid(), CancellationToken.None));

        Assert.AreEqual(1, handler.Requests.Count);
        Assert.IsTrue(error.Message.Contains("401", StringComparison.Ordinal));
        Assert.IsFalse(error.Message.Contains("wrong-password", StringComparison.Ordinal));
    }

    [TestMethod]
    public async Task RequestAsync_RejectsMalformedSuccessfulAuthenticationResponse()
    {
        var handler = new RecordingHandler(_ => Json(HttpStatusCode.OK, "not-json"));
        using var http = new HttpClient(handler);
        var client = new SupabaseWorkstationEnrollmentClient(http);

        await Assert.ThrowsExceptionAsync<EnrollmentRequestException>(() => client.SubmitOrRefreshAsync(
            "https://example.supabase.co", "public-test-key", "employee@example.test", "password",
            "WORKSTATION-1", Guid.NewGuid(), CancellationToken.None));

        Assert.AreEqual(1, handler.Requests.Count);
    }

    [TestMethod]
    public async Task RequestAsync_DoesNotContinueAfterAuthenticationRedirect()
    {
        var redirect = new HttpResponseMessage(HttpStatusCode.Redirect)
        {
            Headers = { Location = new Uri("http://untrusted.example/sign-in") }
        };
        var handler = new RecordingHandler(_ => redirect);
        using var http = new HttpClient(handler);
        var client = new SupabaseWorkstationEnrollmentClient(http);

        await Assert.ThrowsExceptionAsync<EnrollmentRequestException>(() => client.SubmitOrRefreshAsync(
            "https://example.supabase.co", "public-test-key", "employee@example.test", "password",
            "WORKSTATION-1", Guid.NewGuid(), CancellationToken.None));

        Assert.AreEqual(1, handler.Requests.Count);
    }

    private static HttpResponseMessage Json(HttpStatusCode status, string body) =>
        new(status) { Content = new StringContent(body, Encoding.UTF8, "application/json") };

    private const string StatusJson = """
        {
          "installation_id":"9b78d11a-18ce-4a8c-9d55-6ae5f18f03e2",
          "active":true,
          "enrollment_status":"pending",
          "site_reviews":[
            {"workplace_id":"a6000000-0000-4000-8000-000000000001","workplace_name":"Alpha Office","status":"pending"},
            {"workplace_id":"a6000000-0000-4000-8000-000000000002","workplace_name":"Beta Office","status":"approved"}
          ]
        }
        """;

    private sealed class RecordingHandler(params Func<HttpRequestMessage, HttpResponseMessage>[] responses) : HttpMessageHandler
    {
        private int _responseIndex;
        public List<RequestRecord> Requests { get; } = [];

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var body = request.Content is null ? "" : await request.Content.ReadAsStringAsync(cancellationToken);
            Requests.Add(new RequestRecord(request.RequestUri!.PathAndQuery,
                request.Headers.Authorization?.ToString() ?? "", body,
                request.Headers.TryGetValues("x-workstation-credential", out var credentials) ? credentials.Single() : null));
            return responses[_responseIndex++](request);
        }
    }

    private sealed record RequestRecord(string PathAndQuery, string Authorization, string Body, string? WorkstationCredential);

    private sealed class FakeCredentialStore : IWorkstationCredentialStore
    {
        public string? SavedCredential { get; private set; }
        public string? TryLoad(string installationId) => SavedCredential;
        public void Save(string installationId, string credential) => SavedCredential = credential;
        public void Delete() => SavedCredential = null;
    }
}
