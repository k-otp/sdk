import dev.kotp.sdk.KotpClient;

public class Consumer {
    public static void main(String[] args) {
        try (var client = new KotpClient("sk_test_installation_fixture")) {
            System.out.println(client.getClass().getName());
        }
    }
}
