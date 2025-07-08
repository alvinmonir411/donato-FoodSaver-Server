const express = require("express");
const cors = require("cors");
const dotenv = require("dotenv");
const { ObjectId } = require("mongodb");
const admin = require("firebase-admin");
const { MongoClient, ServerApiVersion } = require("mongodb");
const Stripe = require("stripe");

dotenv.config();

// Initialize app
const app = express();
const port = process.env.PORT || 5000;

// Middleware
app.use(cors());
app.use(express.json());
// stripe Payment
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
app.post("/create-payment-intent", async (req, res) => {
  const { amount } = req.body;

  try {
    const paymentIntent = await stripe.paymentIntents.create({
      amount: amount * 100, // Stripe uses cents
      currency: "usd",
      payment_method_types: ["card"],
    });

    res.send({
      clientSecret: paymentIntent.client_secret,
    });
  } catch (error) {
    res.status(500).send({ error: error.message });
  }
});
// Verify the token using Firebase Admin SDK\
const decoded = Buffer.from(
  process.env.VITE_FIREBASE_Service_KEY,
  "base64"
).toString("utf8");
const serviceAccount = JSON.parse(decoded);

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
});
const verifyFirebaseToken = async (req, res, next) => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ message: "Unauthorized: No token provided" });
  }

  const token = authHeader.split(" ")[1];

  try {
    const decodedToken = await admin.auth().verifyIdToken(token);
    req.user = decodedToken;

    next();
  } catch (error) {
    console.error("Token verification failed:", error);
    return res.status(401).json({ message: "Unauthorized: Invalid token" });
  }
};

// Test route
app.get("/", (req, res) => {
  res.send("AssignMent 12 Server is running!");
});

const uri = process.env.VITE_URI;

const client = new MongoClient(uri, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
    serverSelectionTimeoutMS: 10000,
  },
});

async function run() {
  try {
    await client.connect();
    const userCollection = client.db("ZapshipDb").collection("User");
    const donationCollection = client.db("ZapshipDb").collection("Donations");
    const favoriteCollection = client.db("ZapshipDb").collection("Favorites");
    const charityRequestsCollection = client
      .db("ZapshipDb")
      .collection("charityRoleRequests");
    // get user role
    app.get("/users/role/:email", verifyFirebaseToken, async (req, res) => {
      const email = req.params.email;
      try {
        const user = await userCollection.findOne({ email });
        if (!user) return res.status(404).json({ message: "User not found" });
        res.json({ role: user.role });
      } catch (err) {
        console.error("Role fetch error:", err);
        res.status(500).json({ message: "Internal server error" });
      }
    });

    // For Admin Check
    const verifyAdmin = async (req, res, next) => {
      try {
        const userEmail = req.user.email;
        const user = await userCollection.findOne({ email: userEmail });

        if (user?.role !== "admin") {
          return res
            .status(403)
            .json({ message: "Access denied: Admins only" });
        }
        next();
      } catch (error) {
        console.error(error);
        res.status(500).json({ message: "Server error" });
      }
    };

    app.post("/user", async (req, res) => {
      const newUser = req.body;

      try {
        const existing = await userCollection.findOne({ email: newUser.email });
        if (existing)
          return res.status(409).send({ message: "User already exists" });

        const result = await userCollection.insertOne(newUser);
        return res.status(201).send(result);
      } catch (err) {
        console.error(err);
        res.status(500).send({ message: "Server error" });
      }
    });
    // thss is for Only Admin ROute
    app.get("/allUsers", verifyFirebaseToken, verifyAdmin, async (req, res) => {
      const result = await userCollection.find().toArray();
      res.send(result);
    });
    // 🚀 Promote to Admin
    app.patch(
      "/users/makeAdmin/:id",
      verifyFirebaseToken,
      verifyAdmin,
      async (req, res) => {
        const id = req.params.id;

        try {
          // Find the user to promote
          const userToPromote = await userCollection.findOne({
            _id: new ObjectId(id),
          });

          if (!userToPromote) {
            return res.status(404).json({ message: "User not found" });
          }

          if (userToPromote.email === "alvinmonir411@gmail.com") {
            return res
              .status(403)
              .json({ message: "Cannot change main admin role" });
          }

          // Update role to admin
          const result = await userCollection.updateOne(
            { _id: new ObjectId(id) },
            { $set: { role: "admin" } }
          );

          res.json({ message: "User promoted to admin" });
        } catch (error) {
          console.error("Error promoting user:", error);
          res.status(500).json({ message: "Server error" });
        }
      }
    );

    // ❌ Delete a User
    app.delete(
      "/users/:id",
      verifyFirebaseToken,
      verifyAdmin,
      async (req, res) => {
        const targetUserId = req.params.id;
        const requesterEmail = req.user.email;

        try {
          const targetUser = await userCollection.findOne({
            _id: new ObjectId(targetUserId),
          });

          if (!targetUser) {
            return res.status(404).json({ message: "User not found" });
          }

          // Prevent others from deleting the main admin
          if (
            targetUser.email === "alvinmonir411@gmail.com" &&
            requesterEmail !== "alvinmonir411@gmail.com"
          ) {
            return res
              .status(403)
              .json({ message: "You cannot delete the main admin." });
          }

          const result = await userCollection.deleteOne({
            _id: new ObjectId(targetUserId),
          });

          res.send(result);
        } catch (err) {
          console.error("Delete user failed:", err);
          res.status(500).send({ message: "Failed to delete user" });
        }
      }
    ); // GET all charity requests (for admin dashboard)
    app.get(
      "/charity_role_requests",
      verifyFirebaseToken,
      verifyAdmin,
      async (req, res) => {
        try {
          const result = await charityRequestsCollection.find().toArray();
          res.status(200).json(result);
        } catch (error) {
          res.status(500).json({ message: "Failed to load charity requests" });
        }
      }
    );

    // PATCH to approve or reject a request
    app.patch(
      "/charity_role_requests/:id",
      verifyFirebaseToken,
      verifyAdmin,
      async (req, res) => {
        const { id } = req.params;
        const { status } = req.body;

        try {
          const result = await charityRequestsCollection.updateOne(
            { _id: new ObjectId(id) },
            { $set: { requestStatus: status } }
          );

          // Optionally update the user's role in another collection
          if (status === "Approved") {
            await userCollection.updateOne(
              { email: req.body.email },
              { $set: { role: "charity" } },
              { upsert: true }
            );
          }

          res.json({ message: `Request ${status}`, result });
        } catch (err) {
          res.status(500).json({ message: "Failed to update request" });
        }
      }
    );

    // here is for User

    // ✅ Search user by email or name
    app.get(
      "/users/search",
      verifyFirebaseToken,
      verifyAdmin,
      async (req, res) => {
        const query = req.query.query;
        const user = await userCollection.findOne({
          $or: [{ email: query }, { name: { $regex: query, $options: "i" } }],
        });

        if (user) {
          res.send(user);
        } else {
          res.status(404).send({ message: "User not found" });
        }
      }
    );

    // ✅ Update user role
    app.patch("/users/update-role", async (req, res) => {
      const { email, role } = req.body;
      const result = await userCollection.updateOne(
        { email },
        { $set: { role } }
      );

      res.send(result);
    });

    app.get("/api/user/me", verifyFirebaseToken, async (req, res) => {
      const email = req.user.email; // Get email from Firebase token

      try {
        const user = await userCollection.findOne({ email });
        if (!user) {
          return res.status(404).json({ message: "User not found" });
        }

        // Send the user profile data (e.g., name, photoUrl)
        res.json({
          name: user.name,
          photoUrl: user.photoUrl,
        });
      } catch (error) {
        console.error("Error fetching user data", error);
        res.status(500).json({ message: "Internal server error" });
      }
    });

    // 2. Update User Profile Route (PUT /api/user/update)
    app.put("/api/user/update", verifyFirebaseToken, async (req, res) => {
      const { name, photoUrl } = req.body;
      const email = req.user.email; // Get email from Firebase token

      try {
        const updatedUser = await userCollection.updateOne(
          { email },
          { $set: { name, photoUrl } }
        );

        if (updatedUser.matchedCount === 0) {
          return res.status(404).json({ message: "User not found" });
        }

        res.json({ message: "Profile updated successfully" });
      } catch (error) {
        console.error("Error updating user profile", error);
        res.status(500).json({ message: "Internal server error" });
      }
    });
    // for delet users
    app.delete("/users/:email", async (req, res) => {
      const email = req.params.email;
      if (!email) {
        return res.status(400).json({ error: "Email is required" });
      }

      try {
        const user = await userCollection.findOne({ email });
        if (!user) {
          return res.status(404).json({ error: "User not found" });
        }

        const deleteResult = await userCollection.deleteOne({ email });
        if (deleteResult.deletedCount === 0) {
          return res
            .status(500)
            .json({ error: "Failed to delete user from DB" });
        }

        res.json({ message: "User deleted successfully" });
      } catch (error) {
        console.error("Error deleting user:", error);
        res.status(500).json({ error: "Internal server error" });
      }
    });

    // for become cheryti
    app.post("/charity_role_requests", async (req, res) => {
      try {
        const {
          email,
          transactionId,
          amount,
          paymentStatus = "Paid",
          requestStatus = "Pending",
          createdAt,
        } = req.body;

        // Check if user already requested charity role
        const existingRequest = await charityRequestsCollection.findOne({
          email,
        });

        if (existingRequest) {
          return res.status(400).json({
            success: false,
            message:
              "You have already applied for the charity role. Please wait for approval.",
          });
        }

        const request = {
          email,
          transactionId,
          amount,
          paymentStatus,
          requestStatus,
          createdAt: createdAt ? new Date(createdAt) : new Date(),
        };

        const result = await charityRequestsCollection.insertOne(request);

        res.status(201).json({
          success: true,
          message: "Charity role request submitted successfully",
          insertedId: result.insertedId,
        });
      } catch (error) {
        console.error("Error submitting charity role request:", error);
        res.status(500).json({
          success: false,
          message: "Failed to submit charity role request",
        });
      }
    });
    // Check if user already applied
    app.get("/charity_role_requests/check/:email", async (req, res) => {
      try {
        const { email } = req.params;

        const existingRequest = await charityRequestsCollection.findOne({
          email,
          requestStatus: { $in: ["Pending", "Approved"] },
        });

        if (existingRequest) {
          return res.json({ applied: true });
        } else {
          return res.json({ applied: false });
        }
      } catch (error) {
        console.error(error);
        res.status(500).json({ message: "Server error" });
      }
    });

    // for restrurent

    app.post("/donations", verifyFirebaseToken, async (req, res) => {
      try {
        const donation = req.body;
        donation.isVerified = "Pending";
        donation.donationStatus = "Available";
        donation.createdAt = new Date();

        const result = await donationCollection.insertOne(donation);
        res.send(result);
      } catch (error) {
        console.error("Error adding donation:", error);
        res.status(500).send({ message: "Failed to add donation" });
      }
    });
    app.get("/my-donations", verifyFirebaseToken, async (req, res) => {
      const email = req.query.email;
      console.log("Looking for donations from:", email);
      const matchedDonations = await donationCollection
        .find({ restaurantEmail: email })
        .toArray();

      res.send(matchedDonations);
    });

    app.get("/alldonations", verifyFirebaseToken, async (req, res) => {
      try {
        const donations = await donationCollection
          .find({ isVerified: "Verified" })
          .sort({ createdAt: -1 })
          .toArray();
        res.send(donations);
      } catch (error) {
        console.error(error);
        res.status(500).send({ message: "Server error" });
      }
    });

    // for update doantion
    app.get("/donations/:id", verifyFirebaseToken, async (req, res) => {
      const { id } = req.params;

      if (!ObjectId.isValid(id)) {
        return res.status(400).send({ message: "Invalid donation ID" });
      }

      const donation = await donationCollection.findOne({
        _id: new ObjectId(id),
      });
      if (!donation) {
        return res.status(404).send({ message: "Donation not found" });
      }

      res.send(donation);
    });
    app.put("/donations/:id", verifyFirebaseToken, async (req, res) => {
      const id = req.params.id;
      const updatedDonation = { ...req.body, status: "Pending" };
      const result = await donationCollection.updateOne(
        { _id: new ObjectId(id) },
        { $set: updatedDonation }
      );
      res.send(result);
    });

    // GET Pending Donations (for admin)

    // GET donations with optional status filter
    app.get("/donations", async (req, res) => {
      const { status } = req.query;

      let query = {};
      // If a valid status is provided in the query, add it to the filter
      if (status && ["Pending", "Verified", "Rejected"].includes(status)) {
        query.isVerified = status;
      }

      try {
        const result = await donationCollection.find(query).toArray();
        res.send(result);
      } catch (err) {
        console.error("Error fetching donations:", err);
        res.status(500).send({ error: "Server error" });
      }
    });

    // PATCH to update isVerified and status
    app.patch(
      "/donations/:id/status",
      verifyFirebaseToken,
      verifyAdmin,
      async (req, res) => {
        const { id } = req.params;
        const { isVerified, status } = req.body;

        try {
          const result = await donationCollection.updateOne(
            { _id: new ObjectId(id) },
            { $set: { isVerified, status } }
          );

          if (result.modifiedCount === 0) {
            return res
              .status(404)
              .send({ error: "Donation not found or not updated" });
          }
          res.send({ message: "Status updated successfully" });
        } catch (err) {
          console.error("Error updating status:", err);
          res.status(500).send({ error: "Server error" });
        }
      }
    );
    // donation Requested

    app.patch(
      "/donations/:id/request",
      verifyFirebaseToken,
      async (req, res) => {
        const { id } = req.params;
        console.log(id);
        const {
          charityEmail,
          charityName,
          requestDescription,
          requestPickupTime,
          Pickupstatus,
        } = req.body;

        try {
          const result = await donationCollection.updateOne(
            {
              _id: new ObjectId(id),
              donationStatus: "Available", // optional condition
              isVerified: "Verified", // make sure only verified donations are updated
            },
            {
              $set: {
                status: "Requested",
                requestedBy: charityEmail,
                charityName,
                requestDescription,
                requestPickupTime,
                Pickupstatus,
              },
            }
          );

          if (result.modifiedCount === 0) {
            return res
              .status(404)
              .json({ message: "No donation updated. Check ID or status." });
          }

          res.json({ message: "Donation requested successfully!" });
        } catch (error) {
          console.error("Error updating donation request:", error);
          res.status(500).json({ message: "Internal server error." });
        }
      }
    );
    app.get("/restaurant/donations", verifyFirebaseToken, async (req, res) => {
      const { email, status } = req.query;

      const filter = { restaurantEmail: email };
      if (status) filter.status = status;

      try {
        const donations = await donationCollection
          .find(filter)
          .sort({ createdAt: -1 })
          .toArray();

        res.send(donations);
      } catch (err) {
        console.error(err);
        res.status(500).json({ message: "Server error" });
      }
    });

    // retrurent response
    app.patch(
      "/donations/:id/respond",
      verifyFirebaseToken,
      async (req, res) => {
        const { id } = req.params;
        const { action } = req.body; // expected values: "accept" or "reject"

        try {
          // Find the donation by id that currently has status "Requested"
          const filter = { _id: new ObjectId(id), status: "Requested" };

          let updateDoc = {};

          if (action === "accept") {
            updateDoc = {
              $set: {
                status: "Accepted",
                donationStatus: "Requested", // or whichever field you use to track main status
                Pickupstatus: "Pending",
              },
            };
          } else if (action === "reject") {
            updateDoc = {
              $set: {
                status: "Rejected",
                donationStatus: "Available", // reset to available so it can be requested again
                Pickupstatus: "Cancelled",
                charityName: null,
                requestedBy: null,
                requestDescription: null,
                requestPickupTime: null,
              },
            };
          } else {
            return res.status(400).json({ message: "Invalid action" });
          }

          const result = await donationCollection.updateOne(filter, updateDoc);

          if (result.modifiedCount === 0) {
            return res.status(404).json({
              message: "No donation updated, maybe wrong status or ID",
            });
          }

          res.json({ message: `Donation request ${action}ed successfully` });
        } catch (error) {
          console.error("Error responding to donation request:", error);
          res.status(500).json({ message: "Internal server error" });
        }
      }
    );
    // for pickup confirm
    app.patch(
      "/donations/:id/pickup",
      verifyFirebaseToken,
      async (req, res) => {
        const { id } = req.params;
        const userEmail = req.user.email;

        try {
          // Make sure only the charity who requested can confirm pickup
          const donation = await donationCollection.findOne({
            _id: new ObjectId(id),
          });

          if (!donation) {
            return res.status(404).json({ message: "Donation not found" });
          }

          if (donation.requestedBy !== userEmail) {
            return res.status(403).json({
              message:
                "You are not authorized to confirm pickup for this donation.",
            });
          }

          if (donation.Pickupstatus === "Confirmed") {
            return res
              .status(400)
              .json({ message: "Pickup already confirmed." });
          }

          // Update pickup status to Confirmed
          const result = await donationCollection.updateOne(
            { _id: new ObjectId(id) },
            {
              $set: {
                Pickupstatus: "Confirmed",
                donationStatus: "Successfully Donated",
              },
            }
          );

          if (result.modifiedCount === 0) {
            return res
              .status(500)
              .json({ message: "Failed to confirm pickup." });
          }

          res.json({ message: "Pickup confirmed successfully." });
        } catch (error) {
          console.error("Pickup confirmation error:", error);
          res.status(500).json({ message: "Internal server error." });
        }
      }
    );

    // for favart
    app.post("/favorites", verifyFirebaseToken, async (req, res) => {
      const { donationId } = req.body;
      const userEmail = req.user.email;
      console.log(donationId);
      // Prevent duplicates
      const existing = await favoriteCollection.findOne({
        userEmail,
        donationId,
      });
      if (existing)
        return res.status(409).send({ message: "Already in favorites" });

      const result = await favoriteCollection.insertOne({
        userEmail,
        donationId,
        savedAt: new Date(),
      });
      res.send(result);
    });
    app.get("/favorites", verifyFirebaseToken, async (req, res) => {
      const userEmail = req.user.email;

      const favorites = await favoriteCollection.find({ userEmail }).toArray();

      const donationIds = favorites.map((f) => new ObjectId(f.donationId));
      const donations = await donationCollection
        .find({ _id: { $in: donationIds } })
        .toArray();

      res.send(donations);
    });
    app.delete(
      "/favorites/:donationId",
      verifyFirebaseToken,
      async (req, res) => {
        const userEmail = req.user.email;
        const { donationId } = req.params;

        const result = await favoriteCollection.deleteOne({
          userEmail,
          donationId,
        });
        res.send(result);
      }
    );
    await client.db("admin").command({ ping: 1 });
    console.log(
      "Pinged your deployment. You successfully connected to MongoDB!"
    );
  } finally {
  }
}
run().catch(console.dir);

// Start server
app.listen(port, () => {
  console.log(`Server is listening on port ${port}`);
});
